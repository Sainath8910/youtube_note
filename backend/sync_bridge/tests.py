import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIRequestFactory, force_authenticate

from folders.models import Folder
from notes.models import Note
from .authentication import BridgePrincipal
from .models import ChangeEvent, SyncConflict
from .services import _parse_time, apply_change, portable_snapshot
from .views import PeerApplyView, PeerConflictView, PeerHistoryView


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
