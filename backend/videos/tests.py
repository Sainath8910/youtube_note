from types import SimpleNamespace
from unittest.mock import patch
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APITestCase

from .models import Video
from .services.transcript import fetch_youtube_transcript


class TranscriptFetchingTests(APITestCase):
    def _fetch_transcript(self, snippets):
        transcript = SimpleNamespace(
            language_code="en",
            fetch=lambda: SimpleNamespace(
                language_code="en",
                snippets=snippets,
            ),
        )
        api = SimpleNamespace(list=lambda youtube_id: [transcript])
        with patch(
            "videos.services.transcript.YouTubeTranscriptApi",
            return_value=api,
        ):
            return fetch_youtube_transcript("dQw4w9WgXcQ")

    def test_accepts_more_than_5000_segments(self):
        snippets = [
            SimpleNamespace(text="x", start=index, duration=1.0)
            for index in range(5001)
        ]

        transcript = self._fetch_transcript(snippets)

        self.assertEqual(len(transcript["segments"]), 5001)

    def test_accepts_more_than_one_million_characters(self):
        snippets = [
            SimpleNamespace(text="x" * 1000, start=index, duration=1.0)
            for index in range(1001)
        ]

        transcript = self._fetch_transcript(snippets)

        self.assertEqual(len(transcript["segments"]), 1001)
        self.assertEqual(
            sum(len(segment["text"]) for segment in transcript["segments"]),
            1_001_000,
        )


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
    def test_long_transcript_is_saved_and_returned(self, fetch):
        segments = [
            {"text": "x" * 201, "start": index, "duration": 1.0}
            for index in range(5001)
        ]
        fetch.return_value = {"language": "en", "segments": segments}

        response = self.client.post("/api/videos/dQw4w9WgXcQ/transcript/")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            len(response.data["transcript"]["segments"]),
            5001,
        )
        video = Video.objects.get(youtube_id="dQw4w9WgXcQ")
        self.assertEqual(len(video.transcript), 5001)
        self.assertGreater(
            sum(len(segment["text"]) for segment in video.transcript),
            1_000_000,
        )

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
