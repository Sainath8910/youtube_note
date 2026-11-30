from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.request import Request
from rest_framework.test import APIRequestFactory
from rest_framework.test import APITestCase
from unittest.mock import patch
import jwt

from folders.models import Folder
from notes.models import Note
from playlists.models import Playlist
from sync_bridge.services import snapshot_rows
from users.authentication import SupabaseJWTAuthentication


class CrossUserAuthorizationTests(APITestCase):
    def setUp(self):
        User = get_user_model()
        self.user_a = User.objects.create_user(
            username="authorization_a",
            password="test-password",
        )
        self.user_b = User.objects.create_user(
            username="authorization_b",
            password="test-password",
        )
        self.note_b = Note.objects.create(
            user=self.user_b,
            title="User B note",
            note_type=Note.NoteType.STANDALONE,
            document={"version": 1, "blocks": []},
        )
        self.folder_b = Folder.objects.create(
            user=self.user_b,
            name="User B folder",
        )
        self.playlist_b = Playlist.objects.create(
            user=self.user_b,
            kind=Playlist.Kind.CUSTOM,
            title="User B playlist",
        )
        self.client.force_authenticate(self.user_a)

    def test_cross_user_note_get_patch_delete_are_denied(self):
        detail_url = f"/api/notes/{self.note_b.pk}/"
        self.assertEqual(self.client.get(detail_url).status_code, 404)
        self.assertEqual(
            self.client.patch(detail_url, {"title": "Hijacked"}, format="json").status_code,
            404,
        )
        self.assertEqual(self.client.delete(detail_url).status_code, 404)
        self.note_b.refresh_from_db()
        self.assertEqual(self.note_b.title, "User B note")
        self.assertIsNone(self.note_b.deleted_at)

    def test_cross_user_folder_assignment_is_rejected(self):
        response = self.client.post(
            "/api/notes/",
            {
                "title": "Cross-user relationship",
                "note_type": Note.NoteType.STANDALONE,
                "folder": self.folder_b.pk,
                "document": {"version": 1, "blocks": []},
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(
            Note.objects.filter(
                user=self.user_a,
                title="Cross-user relationship",
            ).exists()
        )

    def test_cross_user_folder_get_patch_delete_are_denied(self):
        detail_url = f"/api/folders/{self.folder_b.pk}/"
        self.assertEqual(self.client.get(detail_url).status_code, 404)
        self.assertEqual(
            self.client.patch(detail_url, {"name": "Hijacked"}, format="json").status_code,
            404,
        )
        self.assertEqual(self.client.delete(detail_url).status_code, 404)
        self.folder_b.refresh_from_db()
        self.assertEqual(self.folder_b.name, "User B folder")
        self.assertIsNone(self.folder_b.deleted_at)

    def test_cross_user_playlist_get_patch_delete_are_denied(self):
        detail_url = f"/api/playlists/{self.playlist_b.pk}/"
        self.assertEqual(self.client.get(detail_url).status_code, 404)
        self.assertEqual(
            self.client.patch(detail_url, {"title": "Hijacked"}, format="json").status_code,
            404,
        )
        self.assertEqual(self.client.delete(detail_url).status_code, 404)
        self.playlist_b.refresh_from_db()
        self.assertEqual(self.playlist_b.title, "User B playlist")
        self.assertIsNone(self.playlist_b.deleted_at)

    def test_cross_user_trash_operations_are_denied(self):
        self.note_b.deleted_at = timezone.now()
        self.note_b.save(update_fields=("deleted_at", "updated_at"))
        restore_url = f"/api/notes/trash/note/{self.note_b.pk}/restore/"
        delete_url = f"/api/notes/trash/note/{self.note_b.pk}/permanent/"
        self.assertEqual(self.client.post(restore_url).status_code, 404)
        self.assertEqual(self.client.delete(delete_url).status_code, 404)
        self.note_b.refresh_from_db()
        self.assertIsNotNone(self.note_b.deleted_at)

    def test_sync_snapshot_only_contains_authenticated_user_records(self):
        rows = snapshot_rows(self.user_a)
        self.assertFalse(any(
            row["record_uuid"] == str(self.note_b.sync_uuid)
            for row in rows
        ))


class JWTAuthenticationTests(APITestCase):
    def setUp(self):
        self.factory = APIRequestFactory()

    def request(self, authorization=""):
        return Request(self.factory.get(
            "/api/users/me/",
            HTTP_AUTHORIZATION=authorization,
        ))

    def test_missing_and_malformed_authorization_are_rejected(self):
        authenticator = SupabaseJWTAuthentication()
        self.assertIsNone(authenticator.authenticate(self.request()))
        with self.assertRaises(AuthenticationFailed):
            authenticator.authenticate(self.request("Bearer"))
        with self.assertRaises(AuthenticationFailed):
            authenticator.authenticate(self.request("Basic abc"))

    @patch("users.authentication.jwt.get_unverified_header")
    def test_unsupported_algorithm_is_rejected(self, get_header):
        get_header.return_value = {"alg": "HS384"}
        with self.assertRaises(AuthenticationFailed):
            SupabaseJWTAuthentication().authenticate(
                self.request("Bearer invalid-token")
            )

    @patch("users.authentication.jwt.get_unverified_header")
    @patch("users.authentication.jwt.decode")
    def test_expired_or_invalid_signature_is_rejected(self, decode, get_header):
        get_header.return_value = {"alg": "HS256"}
        decode.side_effect = jwt.InvalidSignatureError("signature mismatch")
        with self.assertRaises(AuthenticationFailed):
            SupabaseJWTAuthentication().authenticate(
                self.request("Bearer invalid-token")
            )
