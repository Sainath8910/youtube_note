from django.conf import settings
from django.test import SimpleTestCase

from .throttles import (
    PlaylistBulkThrottle,
    ProfileMutationThrottle,
    SyncBridgeThrottle,
    TranscriptRetrievalThrottle,
)


class ThrottlingConfigurationTests(SimpleTestCase):
    def test_test_environment_uses_local_cache(self):
        self.assertIn(
            "LocMemCache",
            settings.CACHES["default"]["BACKEND"],
        )

    def test_endpoint_throttle_scopes_are_configured(self):
        self.assertEqual(TranscriptRetrievalThrottle.scope, "transcript")
        self.assertEqual(PlaylistBulkThrottle.scope, "playlist_bulk")
        self.assertEqual(SyncBridgeThrottle.scope, "sync_bridge")
        self.assertEqual(ProfileMutationThrottle.scope, "profile_mutation")
        for scope in ("transcript", "playlist_bulk", "sync_bridge", "profile_mutation"):
            self.assertIn(scope, settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"])

    def test_test_cache_is_local_and_isolated(self):
        self.assertIn("LocMemCache", settings.CACHES["default"]["BACKEND"])
        self.assertEqual(settings.SESSION_COOKIE_SAMESITE, "Lax")
        self.assertEqual(settings.CSRF_COOKIE_SAMESITE, "Lax")

    def test_health_endpoint_is_non_sensitive(self):
        response = self.client.get("/api/health/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok"})
