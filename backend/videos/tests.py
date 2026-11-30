from unittest.mock import patch
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Video


class TranscriptViewTests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="transcript_test",
            password="test-password",
        )
        self.client.force_authenticate(self.user)

    @patch("videos.views.fetch_youtube_transcript")
    def test_transcript_success(self, fetch):
        fetch.return_value = {
            "language": "en",
            "segments": [{"text": "Hello", "start": 0.0, "duration": 1.0}],
        }
        response = self.client.post("/api/videos/dQw4w9WgXcQ/transcript/")
        self.assertEqual(response.status_code, 200)
        video = Video.objects.get(youtube_id="dQw4w9WgXcQ")
        self.assertEqual(video.transcript_status, Video.TranscriptStatus.READY)
        self.assertEqual(video.transcript_language, "en")

    @patch("videos.views.fetch_youtube_transcript")
    def test_concurrent_request_is_claimed_once(self, fetch):
        fetch.return_value = {
            "language": "en",
            "segments": [{"text": "Hello", "start": 0.0, "duration": 1.0}],
        }
        first = self.client.post("/api/videos/dQw4w9WgXcQ/transcript/")
        second = self.client.post("/api/videos/dQw4w9WgXcQ/transcript/")
        self.assertIn(first.status_code, {200, 202})
        self.assertIn(second.status_code, {200, 202})
        self.assertEqual(fetch.call_count, 1)

    def test_stale_fetching_state_is_recoverable(self):
        video = Video.objects.create(
            youtube_id="dQw4w9WgXcQ",
            transcript_status=Video.TranscriptStatus.FETCHING,
        )
        Video.objects.filter(pk=video.pk).update(updated_at=timezone.now() - timedelta(minutes=10))
        with patch("videos.views.fetch_youtube_transcript") as fetch:
            fetch.return_value = {
                "language": "en",
                "segments": [{"text": "Recovered", "start": 0.0, "duration": 1.0}],
            }
            response = self.client.post("/api/videos/dQw4w9WgXcQ/transcript/")
        self.assertEqual(response.status_code, 200)
        video.refresh_from_db()
        self.assertEqual(video.transcript_status, Video.TranscriptStatus.READY)

    @patch("videos.views.fetch_youtube_transcript")
    def test_stale_worker_cannot_overwrite_newer_success(self, fetch):
        def stale_fetch(youtube_id):
            Video.objects.filter(youtube_id=youtube_id).update(
                transcript=[{"text": "New claim", "start": 0.0, "duration": 1.0}],
                transcript_language="en",
                transcript_status=Video.TranscriptStatus.READY,
                updated_at=timezone.now(),
            )
            return {
                "language": "en",
                "segments": [{"text": "Stale claim", "start": 0.0, "duration": 1.0}],
            }

        fetch.side_effect = stale_fetch
        response = self.client.post("/api/videos/dQw4w9WgXcQ/transcript/")
        self.assertEqual(response.status_code, 409)
        video = Video.objects.get(youtube_id="dQw4w9WgXcQ")
        self.assertEqual(video.transcript_status, Video.TranscriptStatus.READY)
        self.assertEqual(video.transcript, [{"text": "New claim", "start": 0.0, "duration": 1.0}])
