from rest_framework.throttling import UserRateThrottle


class TranscriptRetrievalThrottle(UserRateThrottle):
    scope = "transcript"


class PlaylistBulkThrottle(UserRateThrottle):
    scope = "playlist_bulk"


class SyncBridgeThrottle(UserRateThrottle):
    scope = "sync_bridge"


class ProfileMutationThrottle(UserRateThrottle):
    scope = "profile_mutation"
