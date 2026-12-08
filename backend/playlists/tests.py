from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from notes.models import Note
from videos.models import Video
from .models import Playlist


class PlaylistBulkOperationTests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="playlist_test",
            password="test-password",
        )
        self.client.force_authenticate(self.user)
        self.playlist = Playlist.objects.create(
            user=self.user,
            kind=Playlist.Kind.CUSTOM,
            title="Test playlist",
        )

    def test_duplicate_ids_are_rejected_without_writes(self):
        response = self.client.post(
            f"/api/playlists/{self.playlist.pk}/videos/",
            {
                "videos": [
                    {"youtube_id": "dQw4w9WgXcQ"},
                    {"youtube_id": "dQw4w9WgXcQ"},
                ]
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.playlist.items.count(), 0)

    def test_valid_batch_preserves_order(self):
        response = self.client.post(
            f"/api/playlists/{self.playlist.pk}/videos/",
            {
                "videos": [
                    {"youtube_id": "dQw4w9WgXcQ", "position": 2},
                    {"youtube_id": "9bZkp7q19f0", "position": 1},
                ]
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        positions = list(self.playlist.items.order_by("position").values_list("position", flat=True))
        self.assertEqual(positions, [1, 2])

    @override_settings(PLAYLIST_BULK_MAX_ITEMS=2)
    def test_large_youtube_import_adds_only_visited_videos_in_playlist_order(self):
        playlist = Playlist.objects.create(
            user=self.user,
            kind=Playlist.Kind.YOUTUBE,
            title="Large YouTube playlist",
            youtube_playlist_id="PL1234567890",
        )
        youtube_ids = ["video000001", "video000002", "video000003"]
        for youtube_id in (youtube_ids[0], youtube_ids[2]):
            video = Video.objects.create(youtube_id=youtube_id)
            Note.objects.create(
                user=self.user,
                video=video,
                title="Video note",
                note_type=Note.NoteType.VIDEO,
                document={"version": 1, "blocks": []},
            )
        old_unvisited_video = Video.objects.create(youtube_id="video000004")
        playlist.items.create(video=old_unvisited_video, position=1)

        response = self.client.post(
            f"/api/playlists/{playlist.pk}/videos/",
            {
                "is_youtube_playlist_import": True,
                "total_video_count": 3,
                "videos": [
                    {"youtube_id": youtube_ids[0], "position": 8},
                    {"youtube_id": youtube_ids[1], "position": 2},
                    {"youtube_id": youtube_ids[2], "position": 5},
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data["large_playlist"])
        self.assertEqual(
            response.data["warning"],
            "Playlist is large, so only visited videos were added.",
        )
        playlist.refresh_from_db()
        self.assertTrue(playlist.large_playlist_import)
        list_response = self.client.get("/api/playlists/?kind=YOUTUBE")
        self.assertTrue(
            list_response.data["results"][0]["large_playlist_import"]
        )
        detail_response = self.client.get(
            f"/api/playlists/{playlist.pk}/"
        )
        self.assertTrue(detail_response.data["large_playlist_import"])
        self.assertEqual(
            list(
                playlist.items.order_by("position").values_list(
                    "video__youtube_id",
                    "position",
                )
            ),
            [(youtube_ids[2], 5), (youtube_ids[0], 8)],
        )

    @override_settings(PLAYLIST_BULK_MAX_ITEMS=2)
    def test_small_youtube_import_keeps_unvisited_videos(self):
        playlist = Playlist.objects.create(
            user=self.user,
            kind=Playlist.Kind.YOUTUBE,
            title="Small YouTube playlist",
            youtube_playlist_id="PL0987654321",
        )

        response = self.client.post(
            f"/api/playlists/{playlist.pk}/videos/",
            {
                "is_youtube_playlist_import": True,
                "total_video_count": 2,
                "videos": [
                    {"youtube_id": "video000001", "position": 2},
                    {"youtube_id": "video000002", "position": 1},
                ],
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201)
        self.assertFalse(response.data["large_playlist"])
        playlist.refresh_from_db()
        self.assertFalse(playlist.large_playlist_import)
        self.assertEqual(playlist.items.count(), 2)
