import uuid
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import IntegrityError
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIRequestFactory, force_authenticate

from folders.models import Folder
from notes.models import Note
from videos.models import Video
from .authentication import BridgePrincipal
from .models import ChangeEvent, RecordState, SyncConflict, SyncOperation
from .services import _parse_time, apply_change, portable_snapshot
from .views import (
    PeerAcknowledgeView,
    PeerApplyView,
    PeerConflictView,
    PeerHistoryView,
)


class SyncTimestampAndTombstoneTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="sync_timestamp_test",
            password="test-password",
        )

    def test_valid_timezone_aware_timestamp_is_accepted(self):
        parsed = _parse_time("2026-11-30T20:27:03+05:30")
        self.assertIsNotNone(parsed)

    def test_malformed_and_timezone_naive_timestamps_are_rejected(self):
        self.assertIsNone(_parse_time("not-a-date"))
        self.assertIsNone(_parse_time("2026-11-30T20:27:03"))

    def test_malformed_deleted_timestamp_returns_structured_result(self):
        result = apply_change(
            self.user,
            {
                "entity": "folder",
                "record_uuid": str(uuid.uuid4()),
                "operation_id": str(uuid.uuid4()),
                "base_revision": None,
                "deleted": True,
                "snapshot": {
                    "name": "Deleted folder",
                    "deleted_at": "not-a-date",
                },
            },
            uuid.uuid4(),
        )
        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_deleted_at")


class SyncProtocolIntegrationTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.user_a = User.objects.create_user(
            username="sync_protocol_a",
            password="test-password",
        )
        self.user_b = User.objects.create_user(
            username="sync_protocol_b",
            password="test-password",
        )
        self.peer_id = uuid.uuid4()
        self.factory = APIRequestFactory()

    def peer_request(self, method, path, data=None, query=None):
        request_method = getattr(self.factory, method)
        request = request_method(
            path,
            data=data or {},
            format="json",
        )
        force_authenticate(
            request,
            user=self.user_a,
            token=BridgePrincipal(self.peer_id, {}),
        )
        return request

    def note_change(self, record_uuid, operation_id=None, folder_uuid=None, base_revision=None):
        return {
            "entity": "note",
            "record_uuid": str(record_uuid),
            "operation_id": str(operation_id or uuid.uuid4()),
            "base_revision": base_revision,
            "deleted": False,
            "snapshot": {
                "title": "Synced note",
                "document": {"version": 1, "blocks": []},
                "content": "Portable content",
                "note_type": "STANDALONE",
                "source_url": "",
                "source_title": "",
                "is_pinned": False,
                "folder_sync_uuid": str(folder_uuid) if folder_uuid else None,
                "video_youtube_id": None,
                "timestamp_seconds": None,
            },
        }

    def test_peer_successful_batch_applies_all_operations(self):
        first_uuid = uuid.uuid4()
        second_uuid = uuid.uuid4()
        request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [
                self.note_change(first_uuid),
                self.note_change(second_uuid),
            ]
        })

        response = PeerApplyView.as_view()(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["batch_status"], "accepted")
        self.assertFalse(response.data["rollback"])
        self.assertEqual(
            [result["status"] for result in response.data["results"]],
            ["accepted", "accepted"],
        )
        self.assertTrue(Note.objects.filter(user=self.user_a, sync_uuid=first_uuid).exists())
        self.assertTrue(Note.objects.filter(user=self.user_a, sync_uuid=second_uuid).exists())

    def test_peer_acknowledgment_never_regresses_peer_revision(self):
        record_uuid = uuid.uuid4()
        state = RecordState.objects.create(
            owner=self.user_a,
            entity="note",
            record_uuid=record_uuid,
            revision=10,
        )

        for revision in (9, 5):
            request = self.peer_request(
                "post",
                "/api/sync/v1/peer/acknowledge/",
                {
                    "entity": "note",
                    "record_uuid": str(record_uuid),
                    "revision": revision,
                },
            )
            response = PeerAcknowledgeView.as_view()(request)

            self.assertEqual(response.status_code, 200)
            state.refresh_from_db()
            self.assertEqual(state.peer_revision, 9)

    def test_peer_empty_batch_is_invalid(self):
        request = self.peer_request("post", "/api/sync/v1/peer/apply/", {"changes": []})

        response = PeerApplyView.as_view()(request)

        self.assertEqual(response.status_code, 400)

    def test_peer_integrity_error_rolls_back_and_normalizes_results(self):
        valid_uuid = uuid.uuid4()

        def apply_with_integrity_error(owner, change, peer_id):
            if change["record_uuid"] == str(valid_uuid):
                return apply_change(owner, change, peer_id)
            raise IntegrityError("database constraint rejected operation")

        request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [
                self.note_change(valid_uuid),
                self.note_change(uuid.uuid4()),
            ]
        })

        with patch("sync_bridge.views.apply_change", side_effect=apply_with_integrity_error):
            response = PeerApplyView.as_view()(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["batch_status"], "rejected")
        self.assertTrue(response.data["rollback"])
        self.assertEqual(len(response.data["results"]), 2)
        self.assertTrue(all(
            result["status"] == "rejected"
            for result in response.data["results"]
        ))
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=valid_uuid).exists())
        self.assertFalse(RecordState.objects.filter(owner=self.user_a).exists())
        self.assertFalse(ChangeEvent.objects.filter(owner=self.user_a).exists())
        self.assertFalse(SyncOperation.objects.filter(owner=self.user_a).exists())

    def test_peer_synthetic_batch_rolls_back_accepted_result_and_preserves_invalid_result(self):
        first_uuid = uuid.uuid4()
        request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [
                self.note_change(first_uuid),
                {
                    "entity": "unsupported",
                    "record_uuid": "invalid",
                    "operation_id": "invalid",
                },
            ]
        })

        response = PeerApplyView.as_view()(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["batch_status"], "rejected")
        self.assertTrue(response.data["rollback"])
        self.assertEqual(len(response.data["results"]), 2)
        self.assertEqual(
            response.data["results"][0],
            {"status": "rejected", "reason": "batch_rollback"},
        )
        self.assertEqual(
            response.data["results"][1],
            {"status": "invalid", "reason": "invalid_entity"},
        )
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=first_uuid).exists())
        self.assertFalse(RecordState.objects.filter(owner=self.user_a).exists())
        self.assertFalse(ChangeEvent.objects.filter(owner=self.user_a).exists())
        self.assertFalse(SyncOperation.objects.filter(owner=self.user_a).exists())

    def test_peer_single_and_multiple_invalid_operations_reject_batches(self):
        invalid_change = {
            "entity": "unsupported",
            "record_uuid": "invalid",
            "operation_id": "invalid",
        }
        single_request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [invalid_change],
        })
        single_response = PeerApplyView.as_view()(single_request)

        self.assertEqual(single_response.data["batch_status"], "rejected")
        self.assertTrue(single_response.data["rollback"])
        self.assertEqual(
            single_response.data["results"],
            [{"status": "invalid", "reason": "invalid_entity"}],
        )

        multiple_request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [invalid_change, invalid_change],
        })
        multiple_response = PeerApplyView.as_view()(multiple_request)

        self.assertEqual(multiple_response.data["batch_status"], "rejected")
        self.assertTrue(multiple_response.data["rollback"])
        self.assertEqual(
            multiple_response.data["results"],
            [
                {"status": "invalid", "reason": "invalid_entity"},
                {"status": "invalid", "reason": "invalid_entity"},
            ],
        )
        self.assertFalse(Note.objects.filter(user=self.user_a).exists())
        self.assertFalse(RecordState.objects.filter(owner=self.user_a).exists())
        self.assertFalse(ChangeEvent.objects.filter(owner=self.user_a).exists())
        self.assertFalse(SyncOperation.objects.filter(owner=self.user_a).exists())

    def test_peer_batch_rollback_persists_conflict_for_resolution(self):
        first_uuid = uuid.uuid4()
        first_operation_id = uuid.uuid4()
        conflicting_note = Note.objects.create(
            user=self.user_a,
            title="Local version",
            note_type=Note.NoteType.STANDALONE,
            document={"version": 1, "blocks": []},
        )
        conflict_operation_id = uuid.uuid4()
        conflict_change = self.note_change(
            conflicting_note.sync_uuid,
            operation_id=conflict_operation_id,
            base_revision=0,
        )
        request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [
                self.note_change(first_uuid, operation_id=first_operation_id),
                conflict_change,
            ]
        })

        response = PeerApplyView.as_view()(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["batch_status"], "rejected")
        self.assertTrue(response.data["rollback"])
        self.assertEqual(
            response.data["results"][0],
            {"status": "rejected", "reason": "batch_rollback"},
        )
        conflict_result = response.data["results"][1]
        self.assertEqual(conflict_result["status"], "conflict")
        conflict = SyncConflict.objects.get(pk=conflict_result["conflict_id"])
        self.assertEqual(conflict.owner_id, self.user_a.pk)
        self.assertEqual(conflict.reason, "revision_conflict")
        conflicting_note.refresh_from_db()
        self.assertEqual(conflicting_note.title, "Local version")
        operation = SyncOperation.objects.get(
            owner=self.user_a,
            operation_id=conflict_operation_id,
        )
        self.assertEqual(operation.response, conflict_result)
        conflict_list_request = self.peer_request(
            "get",
            "/api/sync/v1/peer/conflicts/",
        )
        conflict_list_response = PeerConflictView.as_view()(conflict_list_request)
        self.assertIn(
            conflict.pk,
            [item["id"] for item in conflict_list_response.data["conflicts"]],
        )
        retry_request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [conflict_change],
        })
        retry_response = PeerApplyView.as_view()(retry_request)
        self.assertEqual(retry_response.data["results"][0], conflict_result)
        self.assertEqual(
            SyncConflict.objects.filter(owner=self.user_a).count(),
            1,
        )
        resolve_request = self.peer_request(
            "post",
            f"/api/sync/v1/peer/conflicts/{conflict.pk}/resolve/",
            {"choice": "local"},
        )
        resolve_response = PeerConflictView.as_view()(
            resolve_request,
            conflict_id=conflict.pk,
        )
        self.assertEqual(resolve_response.status_code, 200)
        conflict.refresh_from_db()
        self.assertEqual(conflict.status, "resolved")
        self.assertFalse(Note.objects.filter(
            user=self.user_a,
            sync_uuid=first_uuid,
        ).exists())
        self.assertFalse(RecordState.objects.filter(
            owner=self.user_a,
            entity="note",
            record_uuid=first_uuid,
        ).exists())
        self.assertFalse(ChangeEvent.objects.filter(
            owner=self.user_a,
            entity="note",
            record_uuid=first_uuid,
        ).exists())
        self.assertFalse(SyncOperation.objects.filter(
            owner=self.user_a,
            operation_id=first_operation_id,
        ).exists())

    def test_peer_retry_after_rollback_reapplies_operation(self):
        valid_uuid = uuid.uuid4()
        operation_id = uuid.uuid4()
        valid_change = self.note_change(valid_uuid, operation_id)
        invalid_change = {
            "entity": "unsupported",
            "record_uuid": "invalid",
            "operation_id": "invalid",
        }
        first_request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [valid_change, invalid_change],
        })
        first_response = PeerApplyView.as_view()(first_request)
        self.assertTrue(first_response.data["rollback"])
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=valid_uuid).exists())

        retry_request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [valid_change],
        })
        retry_response = PeerApplyView.as_view()(retry_request)

        self.assertEqual(retry_response.data["batch_status"], "accepted")
        self.assertFalse(retry_response.data["rollback"])
        self.assertTrue(Note.objects.filter(user=self.user_a, sync_uuid=valid_uuid).exists())

        repeated_request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [valid_change],
        })
        repeated_response = PeerApplyView.as_view()(repeated_request)
        self.assertEqual(repeated_response.data["batch_status"], "accepted")
        self.assertEqual(Note.objects.filter(user=self.user_a, sync_uuid=valid_uuid).count(), 1)

    def test_note_import_into_live_folder_succeeds(self):
        folder = Folder.objects.create(user=self.user_a, name="Live folder")
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=folder.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "accepted")
        note = Note.objects.get(user=self.user_a, sync_uuid=record_uuid)
        self.assertEqual(note.folder_id, folder.pk)

    def test_note_import_into_trashed_folder_is_rejected(self):
        folder = Folder.objects.create(user=self.user_a, name="Trashed folder")
        folder.deleted_at = timezone.now()
        folder.save(update_fields=("deleted_at", "updated_at"))
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=folder.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).exists())

    def test_note_import_into_folder_with_trashed_ancestor_is_rejected(self):
        parent = Folder.objects.create(user=self.user_a, name="Trashed ancestor")
        folder = Folder.objects.create(
            user=self.user_a,
            name="Active child",
            parent=parent,
        )
        parent.deleted_at = timezone.now()
        parent.save(update_fields=("deleted_at", "updated_at"))
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=folder.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).exists())
        self.assertFalse(RecordState.objects.filter(
            owner=self.user_a, entity="note", record_uuid=record_uuid
        ).exists())

    def test_note_import_into_folder_with_cross_user_ancestor_is_rejected(self):
        foreign_parent = Folder.objects.create(
            user=self.user_b,
            name="Foreign ancestor",
        )
        folder = Folder.objects.create(user=self.user_a, name="Local child")
        Folder.objects.filter(pk=folder.pk).update(parent_id=foreign_parent.pk)
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=folder.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).exists())
        self.assertFalse(RecordState.objects.filter(
            owner=self.user_a, entity="note", record_uuid=record_uuid
        ).exists())

    def test_note_import_into_cyclic_folder_hierarchy_is_rejected(self):
        first = Folder.objects.create(user=self.user_a, name="First")
        second = Folder.objects.create(user=self.user_a, name="Second")
        Folder.objects.filter(pk=first.pk).update(parent_id=second.pk)
        Folder.objects.filter(pk=second.pk).update(parent_id=first.pk)
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=first.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).exists())
        self.assertFalse(RecordState.objects.filter(
            owner=self.user_a, entity="note", record_uuid=record_uuid
        ).exists())

    def test_note_import_with_empty_folder_reference_is_rejected(self):
        change = self.note_change(uuid.uuid4())
        change["snapshot"]["folder_sync_uuid"] = ""

        result = apply_change(self.user_a, change, self.peer_id)

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(
            user=self.user_a,
            sync_uuid=change["record_uuid"],
        ).exists())

    def test_invalid_folder_reference_does_not_import_video_or_note(self):
        youtube_id = "AbCdEfGhIjK"
        change = self.note_change(
            uuid.uuid4(),
            folder_uuid=uuid.uuid4(),
        )
        change["snapshot"].update({
            "note_type": Note.NoteType.VIDEO,
            "video_youtube_id": youtube_id,
            "timestamp_seconds": 12,
        })

        result = apply_change(self.user_a, change, self.peer_id)

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(
            user=self.user_a,
            sync_uuid=change["record_uuid"],
        ).exists())
        self.assertFalse(Video.objects.filter(youtube_id=youtube_id).exists())
        self.assertFalse(RecordState.objects.filter(
            owner=self.user_a,
            entity="note",
            record_uuid=change["record_uuid"],
        ).exists())

    def test_existing_note_is_not_moved_into_trashed_folder(self):
        folder = Folder.objects.create(user=self.user_a, name="Existing live folder")
        note = Note.objects.create(
            user=self.user_a,
            title="Existing note",
            note_type=Note.NoteType.STANDALONE,
            document={"version": 1, "blocks": []},
            folder=folder,
        )
        trashed_folder = Folder.objects.create(
            user=self.user_a,
            name="Existing trashed folder",
            deleted_at=timezone.now(),
        )
        state, _ = RecordState.objects.update_or_create(
            owner=self.user_a,
            entity="note",
            record_uuid=note.sync_uuid,
            defaults={
                "revision": 1,
                "snapshot": portable_snapshot(note),
                "deleted": False,
                "needs_repair": False,
            },
        )

        result = apply_change(
            self.user_a,
            self.note_change(
                note.sync_uuid,
                folder_uuid=trashed_folder.sync_uuid,
                base_revision=1,
            ),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        note.refresh_from_db()
        state.refresh_from_db()
        self.assertEqual(note.folder_id, folder.pk)
        self.assertEqual(note.title, "Existing note")

    def test_note_import_into_nonexistent_folder_is_rejected(self):
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=uuid.uuid4()),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).exists())

    def test_note_import_into_cross_user_folder_is_rejected(self):
        folder = Folder.objects.create(user=self.user_b, name="Private folder")
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=folder.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).exists())

    def test_note_import_after_folder_restoration_succeeds(self):
        folder = Folder.objects.create(
            user=self.user_a,
            name="Restorable folder",
            deleted_at=timezone.now(),
        )
        folder.deleted_at = None
        folder.save(update_fields=("deleted_at", "updated_at"))
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid, folder_uuid=folder.sync_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "accepted")
        note = Note.objects.get(user=self.user_a, sync_uuid=record_uuid)
        self.assertEqual(note.folder_id, folder.pk)

    def test_note_import_without_folder_succeeds(self):
        record_uuid = uuid.uuid4()

        result = apply_change(
            self.user_a,
            self.note_change(record_uuid),
            self.peer_id,
        )

        self.assertEqual(result["status"], "accepted")
        note = Note.objects.get(user=self.user_a, sync_uuid=record_uuid)
        self.assertIsNone(note.folder_id)

    def test_duplicate_operation_is_idempotent(self):
        operation_id = uuid.uuid4()
        record_uuid = uuid.uuid4()
        change = {
            "entity": "note",
            "record_uuid": str(record_uuid),
            "operation_id": str(operation_id),
            "base_revision": None,
            "deleted": False,
            "snapshot": {
                "title": "Synced note",
                "document": {"version": 1, "blocks": []},
                "content": "Portable content",
                "note_type": "STANDALONE",
                "source_url": "",
                "source_title": "",
                "is_pinned": False,
                "folder_sync_uuid": None,
                "video_youtube_id": None,
                "timestamp_seconds": None,
            },
        }
        first = apply_change(self.user_a, change, self.peer_id)
        second = apply_change(self.user_a, change, self.peer_id)
        self.assertEqual(first["status"], "accepted")
        self.assertEqual(second["status"], "accepted")
        self.assertEqual(Note.objects.filter(user=self.user_a, sync_uuid=record_uuid).count(), 1)

    def test_stale_revision_is_conflict_without_record_update(self):
        note = Note.objects.create(
            user=self.user_a,
            title="Before",
            note_type=Note.NoteType.STANDALONE,
            document={"version": 1, "blocks": []},
        )
        change = {
            "entity": "note",
            "record_uuid": str(note.sync_uuid),
            "operation_id": str(uuid.uuid4()),
            "base_revision": 0,
            "deleted": False,
            "snapshot": {
                "title": "After",
                "document": {"version": 1, "blocks": []},
                "content": "",
                "note_type": "STANDALONE",
                "source_url": "",
                "source_title": "",
                "is_pinned": False,
                "folder_sync_uuid": None,
                "video_youtube_id": None,
                "timestamp_seconds": None,
            },
        }
        result = apply_change(self.user_a, change, self.peer_id)
        self.assertEqual(result["status"], "conflict")
        note.refresh_from_db()
        self.assertEqual(note.title, "Before")

    def test_cross_user_folder_reference_is_rejected(self):
        folder_b = Folder.objects.create(user=self.user_b, name="Private")
        record_uuid = uuid.uuid4()
        change = {
            "entity": "folder",
            "record_uuid": str(record_uuid),
            "operation_id": str(uuid.uuid4()),
            "base_revision": None,
            "deleted": False,
            "snapshot": {
                "name": "Attempt",
                "description": "",
                "parent_sync_uuid": str(folder_b.sync_uuid),
            },
        }
        result = apply_change(self.user_a, change, self.peer_id)
        self.assertEqual(result["status"], "invalid")
        self.assertEqual(result["reason"], "invalid_or_missing_dependency")
        self.assertFalse(Folder.objects.filter(user=self.user_a, name="Attempt").exists())

    def test_portable_snapshot_excludes_ai_only_fields(self):
        note = Note.objects.create(
            user=self.user_a,
            title="Portable",
            note_type=Note.NoteType.STANDALONE,
            document={"version": 1, "blocks": []},
        )
        snapshot = portable_snapshot(note)
        for key in (
            "embedding",
            "embeddings",
            "rag_chunks",
            "conversation",
            "questions",
            "analysis",
            "indexing_metadata",
        ):
            self.assertNotIn(key, snapshot)

    def test_peer_batch_rolls_back_when_later_item_is_invalid(self):
        valid_uuid = uuid.uuid4()
        request = self.peer_request("post", "/api/sync/v1/peer/apply/", {
            "changes": [
                {
                    "entity": "note",
                    "record_uuid": str(valid_uuid),
                    "operation_id": str(uuid.uuid4()),
                    "base_revision": None,
                    "snapshot": {
                        "title": "Must roll back",
                        "document": {"version": 1, "blocks": []},
                        "content": "",
                        "note_type": "STANDALONE",
                        "source_url": "",
                        "source_title": "",
                        "is_pinned": False,
                        "folder_sync_uuid": None,
                        "video_youtube_id": None,
                        "timestamp_seconds": None,
                    },
                },
                {"entity": "unsupported", "record_uuid": "invalid", "operation_id": "invalid"},
            ]
        })
        response = PeerApplyView.as_view()(request)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["batch_status"], "rejected")
        self.assertTrue(response.data["rollback"])
        self.assertFalse(Note.objects.filter(user=self.user_a, sync_uuid=valid_uuid).exists())

    def test_peer_history_and_cross_user_conflict_isolation(self):
        event = ChangeEvent.objects.create(
            owner=self.user_a,
            entity="note",
            record_uuid=uuid.uuid4(),
            revision=1,
            snapshot={"title": "Owned"},
        )
        request = self.peer_request("get", "/api/sync/v1/peer/history/")
        response = PeerHistoryView.as_view()(request)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["versions"]), 1)
        self.assertEqual(response.data["versions"][0]["sequence"], event.pk)

        SyncConflict.objects.create(
            owner=self.user_b,
            entity="note",
            local_uuid=uuid.uuid4(),
            reason="revision_conflict",
        )
        request = self.peer_request("get", "/api/sync/v1/peer/conflicts/")
        response = PeerConflictView.as_view()(request)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["conflicts"], [])
