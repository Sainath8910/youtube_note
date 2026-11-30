from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Note
from .serializers import NoteSerializer
from videos.models import Video


class NoteValidationTests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="note_validation",
            password="test-password",
        )
        self.video = Video.objects.create(youtube_id="dQw4w9WgXcQ")
        self.standalone = Note.objects.create(
            user=self.user,
            title="Standalone",
            note_type=Note.NoteType.STANDALONE,
            document={"version": 1, "blocks": []},
        )

    def test_standalone_patch_cannot_receive_video(self):
        serializer = NoteSerializer(
            self.standalone,
            data={"video": self.video.pk},
            partial=True,
            context={"request": type("Request", (), {"user": self.user})()},
        )
        self.assertFalse(serializer.is_valid())
        self.assertIn("video", serializer.errors)

    def test_standalone_patch_cannot_receive_timestamp(self):
        serializer = NoteSerializer(
            self.standalone,
            data={"timestamp_seconds": 12},
            partial=True,
        )
        self.assertFalse(serializer.is_valid())
        self.assertIn("timestamp_seconds", serializer.errors)

    def test_video_patch_cannot_remove_video(self):
        note = Note.objects.create(
            user=self.user,
            title="Video",
            note_type=Note.NoteType.VIDEO,
            video=self.video,
            document={"version": 1, "blocks": []},
        )
        serializer = NoteSerializer(note, data={"video": None}, partial=True)
        self.assertFalse(serializer.is_valid())
        self.assertIn("video", serializer.errors)

    def test_valid_patch_preserves_omitted_fields(self):
        note = Note.objects.create(
            user=self.user,
            title="Video",
            note_type=Note.NoteType.VIDEO,
            video=self.video,
            timestamp_seconds=45,
            document={"version": 1, "blocks": []},
        )
        serializer = NoteSerializer(note, data={"title": "Updated"}, partial=True)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        updated = serializer.save()
        self.assertEqual(updated.video, self.video)
        self.assertEqual(updated.timestamp_seconds, 45)

    def test_unrelated_patch_accepts_legacy_empty_document(self):
        legacy = Note.objects.create(
            user=self.user,
            title="Legacy",
            content="Legacy body remains intact",
            note_type=Note.NoteType.STANDALONE,
            document={},
        )
        serializer = NoteSerializer(
            legacy,
            data={"title": "Renamed", "is_pinned": True},
            partial=True,
            context={"request": type("Request", (), {"user": self.user})()},
        )
        self.assertTrue(serializer.is_valid(), serializer.errors)
        updated = serializer.save()
        self.assertEqual(updated.document, {})
        self.assertEqual(updated.content, "Legacy body remains intact")
        self.assertTrue(updated.is_pinned)

    def test_legacy_folder_patch_preserves_document(self):
        from folders.models import Folder
        legacy = Note.objects.create(
            user=self.user,
            title="Legacy",
            note_type=Note.NoteType.STANDALONE,
            document={},
        )
        folder = Folder.objects.create(user=self.user, name="Legacy folder")
        serializer = NoteSerializer(
            legacy,
            data={"folder": folder.pk},
            partial=True,
            context={"request": type("Request", (), {"user": self.user})()},
        )
        self.assertTrue(serializer.is_valid(), serializer.errors)
        updated = serializer.save()
        self.assertEqual(updated.folder, folder)
        self.assertEqual(updated.document, {})

    def test_patch_rejects_invalid_explicit_document_on_legacy_note(self):
        legacy = Note.objects.create(
            user=self.user,
            title="Legacy",
            note_type=Note.NoteType.STANDALONE,
            document={},
        )
        serializer = NoteSerializer(
            legacy,
            data={"document": {}},
            partial=True,
        )
        self.assertFalse(serializer.is_valid())
        self.assertIn("document", serializer.errors)

    def test_duplicate_document_block_ids_are_rejected(self):
        serializer = NoteSerializer(data={
            "title": "Invalid",
            "note_type": Note.NoteType.STANDALONE,
            "document": {
                "version": 1,
                "blocks": [
                    {"id": "same", "type": "paragraph", "content": "A"},
                    {"id": "same", "type": "heading", "content": "B"},
                ],
            },
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("document", serializer.errors)

    def test_unknown_document_block_type_is_rejected(self):
        serializer = NoteSerializer(data={
            "title": "Invalid",
            "note_type": Note.NoteType.STANDALONE,
            "document": {
                "version": 1,
                "blocks": [{"id": "one", "type": "script", "content": "<script>bad</script>"}],
            },
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("document", serializer.errors)

    def test_valid_png_image_bytes_are_accepted(self):
        png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg=="
        serializer = NoteSerializer(data={
            "title": "Valid image",
            "note_type": Note.NoteType.STANDALONE,
            "document": {
                "version": 1,
                "blocks": [{
                    "id": "image",
                    "type": "image",
                    "content": f"data:image/png;base64,{png}",
                    "metadata": {"image": f"data:image/png;base64,{png}"},
                }],
            },
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_mime_mismatch_is_rejected(self):
        png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg=="
        serializer = NoteSerializer(data={
            "title": "Mismatch",
            "note_type": Note.NoteType.STANDALONE,
            "document": {
                "version": 1,
                "blocks": [{
                    "id": "image",
                    "type": "image",
                    "content": f"data:image/jpeg;base64,{png}",
                }],
            },
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("document", serializer.errors)

    def test_deleted_parent_hides_nested_folder_notes(self):
        from folders.models import Folder
        from notes.views import _live_folder_ids

        parent = Folder.objects.create(user=self.user, name="Parent")
        child = Folder.objects.create(
            user=self.user,
            name="Child",
            parent=parent,
        )
        note = Note.objects.create(
            user=self.user,
            title="Nested",
            note_type=Note.NoteType.STANDALONE,
            folder=child,
            document={"version": 1, "blocks": []},
        )
        parent.deleted_at = timezone.now()
        parent.save(update_fields=("deleted_at", "updated_at"))
        live_ids = _live_folder_ids(self.user)
        self.assertNotIn(parent.pk, live_ids)
        self.assertNotIn(child.pk, live_ids)
        self.assertFalse(Note.objects.filter(pk=note.pk, folder_id__in=live_ids).exists())

    def test_malformed_image_data_uri_is_rejected(self):
        serializer = NoteSerializer(data={
            "title": "Invalid",
            "note_type": Note.NoteType.STANDALONE,
            "document": {
                "version": 1,
                "blocks": [{
                    "id": "image",
                    "type": "image",
                    "content": "",
                    "metadata": {"image": "data:image/svg+xml;base64,PHN2Zz4="},
                }],
            },
        })
        self.assertFalse(serializer.is_valid())
        self.assertIn("document", serializer.errors)
