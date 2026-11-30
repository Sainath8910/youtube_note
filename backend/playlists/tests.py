from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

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
