from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Note
from .serializers import NoteSerializer
from playlists.models import Playlist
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

    def test_block_character_limits_are_enforced(self):
        cases = [
            ("heading", "x" * 501, {}),
            ("paragraph", "x" * 5001, {}),
            ("code", "x" * 20001, {}),
            ("table", "", {"table_rows": [["x" * 501]]}),
            ("checklist", "", {
                "checklist_items": [{"id": "item", "text": "x" * 501, "checked": False}]
            }),
        ]
        for block_type, content, metadata in cases:
            with self.subTest(block_type=block_type):
                serializer = NoteSerializer(data={
                    "title": "Limit test",
                    "note_type": Note.NoteType.STANDALONE,
                    "document": {
                        "version": 1,
                        "blocks": [{
                            "id": "limited",
                            "type": block_type,
                            "content": content,
                            "metadata": metadata,
                        }],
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

    def test_screenshot_accepts_fractional_timestamp_seconds(self):
        image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg=="
        serializer = NoteSerializer(data={
            "title": "Screenshot",
            "note_type": Note.NoteType.STANDALONE,
            "document": {
                "version": 1,
                "blocks": [{
                    "id": "screenshot",
                    "type": "screenshot",
                    "content": "",
                    "metadata": {
                        "image": image,
                        "timestamp_seconds": 12.34,
                    },
                }],
            },
        })
        self.assertTrue(serializer.is_valid(), serializer.errors)

    def test_screenshot_rejects_invalid_timestamp_seconds(self):
        for timestamp in (-0.1, True, float("inf"), float("nan")):
            with self.subTest(timestamp=timestamp):
                serializer = NoteSerializer(data={
                    "title": "Screenshot",
                    "note_type": Note.NoteType.STANDALONE,
                    "document": {
                        "version": 1,
                        "blocks": [{
                            "id": "screenshot",
                            "type": "timestamp",
                            "content": "",
                            "metadata": {"timestamp_seconds": timestamp},
                        }],
                    },
                })
                self.assertFalse(serializer.is_valid())
                self.assertIn("document", serializer.errors)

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


class LargeYouTubePlaylistNoteCreateTests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="large_playlist_note",
            password="test-password",
        )
        self.client.force_authenticate(self.user)

    @override_settings(PLAYLIST_BULK_MAX_ITEMS=2)
    @patch("notes.views.fetch_youtube_metadata")
    def test_note_create_keeps_only_visited_playlist_videos(self, fetch_metadata):
        fetch_metadata.return_value = {
            "title": "Current video",
            "channel_name": "Test channel",
            "channel_handle": "",
            "channel_id": "",
            "thumbnail_url": "https://i.ytimg.com/vi/video000001/hqdefault.jpg",
            "duration_seconds": None,
        }
        existing_visited_video = Video.objects.create(youtube_id="video000003")
        Note.objects.create(
            user=self.user,
            video=existing_visited_video,
            title="Existing note",
            note_type=Note.NoteType.VIDEO,
            document={"version": 1, "blocks": []},
        )
        unvisited_video = Video.objects.create(youtube_id="video000004")
        playlist = Playlist.objects.create(
            user=self.user,
            kind=Playlist.Kind.YOUTUBE,
            title="Large YouTube playlist",
            youtube_playlist_id="PL1234567890",
        )
        playlist.items.create(video=unvisited_video, position=1)

        response = self.client.post(
            "/api/notes/video/",
            {
                "youtube_id": "video000001",
                "title": "Current note",
                "content": "Current note",
                "document": {
                    "version": 1,
                    "blocks": [
                        {
                            "id": "current-note",
                            "type": "paragraph",
                            "content": "Current note",
                        }
                    ],
                },
                "note_type": Note.NoteType.VIDEO,
                "youtube_playlist_id": "PL1234567890",
                "youtube_playlist_total_video_count": 3,
                "youtube_playlist_current_position": 8,
                "youtube_playlist_videos": [
                    {"youtube_id": "video000001", "position": 8},
                    {"youtube_id": "video000002", "position": 2},
                    {"youtube_id": "video000003", "position": 5},
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["playlist_import_warning"])
        playlist.refresh_from_db()
        self.assertTrue(playlist.large_playlist_import)
        self.assertEqual(
            list(
                playlist.items.order_by("position").values_list(
                    "video__youtube_id",
                    "position",
                )
            ),
            [("video000003", 5), ("video000001", 8)],
        )
