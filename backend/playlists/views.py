import uuid
from django.conf import settings

from django.db import transaction
from django.db.models import Count, Max, Prefetch, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from config.throttles import PlaylistBulkThrottle

from videos.models import Video

from .models import Playlist, PlaylistVideo
from .pagination import PlaylistLibraryPagination
from .services import (
    filter_large_youtube_playlist_videos,
    remove_unvisited_youtube_playlist_videos,
)
from .serializers import (
    AddPlaylistVideoSerializer,
    PlaylistDetailSerializer,
    PlaylistSerializer,
)

def _playlists(user):
    return Playlist.objects.filter(user=user, deleted_at__isnull=True).annotate(
        videos_count=Count("items", distinct=True)
    )


class PlaylistListCreateView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        playlists = _playlists(request.user)
        query = request.query_params.get("q", "").strip()
        kind = request.query_params.get("kind", "all")
        ordering = request.query_params.get("sort", "updated")
        if query:
            playlists = playlists.filter(
                Q(title__icontains=query) | Q(channel_name__icontains=query)
            )
        if kind in {Playlist.Kind.YOUTUBE, Playlist.Kind.CUSTOM}:
            playlists = playlists.filter(kind=kind)
        elif kind != "all":
            return Response({"kind": "Choose all, YOUTUBE, or CUSTOM."}, status=400)
        orderings = {
            "updated": ("-updated_at", "id"),
            "added": ("-created_at", "id"),
            "title": ("title", "id"),
            "videos": ("-videos_count", "title", "id"),
        }
        if ordering not in orderings:
            return Response({"sort": "Choose updated, added, title, or videos."}, status=400)
        playlists = playlists.order_by(*orderings[ordering])
        paginator = PlaylistLibraryPagination()
        page = paginator.paginate_queryset(playlists, request, view=self)
        data = PlaylistSerializer(page, many=True, context={"request": request}).data
        return paginator.get_paginated_response(data)

    @transaction.atomic
    def post(self, request):
        serializer = PlaylistSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data["kind"] == Playlist.Kind.YOUTUBE:
            attributes = serializer.validated_data
            playlist, _ = Playlist.objects.get_or_create(
                user=request.user,
                youtube_playlist_id=attributes["youtube_playlist_id"],
                defaults={
                    "kind": Playlist.Kind.YOUTUBE,
                    "title": attributes["title"],
                    "channel_name": attributes.get("channel_name", ""),
                    "thumbnail_url": attributes.get("thumbnail_url", ""),
                    "playlist_url": attributes.get("playlist_url", ""),
                },
            )
            fields = []
            for field in ("title", "channel_name", "thumbnail_url", "playlist_url"):
                value = attributes.get(field)
                if (
                    field == "title"
                    and value in {
                        "Untitled YouTube playlist",
                        f"YouTube playlist {attributes['youtube_playlist_id']}",
                    }
                    and playlist.title != value
                ):
                    continue
                if value and getattr(playlist, field) != value:
                    setattr(playlist, field, value)
                    fields.append(field)
            if playlist.deleted_at is not None:
                playlist.deleted_at = None
                playlist.trash_batch_id = None
                fields.extend(("deleted_at", "trash_batch_id"))
            if fields:
                playlist.save(update_fields=(*fields, "updated_at"))
        else:
            playlist = serializer.save(user=request.user)
        playlist = _playlists(request.user).get(pk=playlist.pk)
        return Response(
            PlaylistSerializer(playlist, context={"request": request}).data,
            status=status.HTTP_201_CREATED,
        )


class PlaylistDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get_object(self, request, pk):
        return get_object_or_404(
            _playlists(request.user).prefetch_related(
                Prefetch("items", queryset=PlaylistVideo.objects.select_related("video"))
            ),
            pk=pk,
        )

    def get(self, request, pk):
        playlist = self.get_object(request, pk)
        return Response(PlaylistDetailSerializer(
            playlist, context={"request": request}
        ).data)

    def patch(self, request, pk):
        playlist = self.get_object(request, pk)
        serializer = PlaylistSerializer(
            playlist, data=request.data, partial=True, context={"request": request}
        )
        serializer.is_valid(raise_exception=True)
        serializer.save()
        playlist = _playlists(request.user).get(pk=playlist.pk)
        return Response(PlaylistSerializer(
            playlist, context={"request": request}
        ).data)

    @transaction.atomic
    def delete(self, request, pk):
        playlist = get_object_or_404(
            Playlist.objects.select_for_update(),
            pk=pk,
            user=request.user,
            deleted_at__isnull=True,
        )
        playlist.deleted_at = timezone.now()
        playlist.trash_batch_id = uuid.uuid4()
        playlist.save(update_fields=("deleted_at", "trash_batch_id", "updated_at"))
        return Response(status=status.HTTP_204_NO_CONTENT)


class PlaylistVideoListCreateView(APIView):
    permission_classes = [IsAuthenticated]
    throttle_classes = [PlaylistBulkThrottle]

    @transaction.atomic
    def post(self, request, pk):
        playlist = get_object_or_404(
            Playlist.objects.select_for_update().filter(
                user=request.user,
                deleted_at__isnull=True,
            ),
            pk=pk,
        )
        videos = request.data.get("videos")
        if videos is not None:
            is_youtube_playlist_import = (
                request.data.get("is_youtube_playlist_import") is True
            )
            if is_youtube_playlist_import and playlist.kind != Playlist.Kind.YOUTUBE:
                return Response(
                    {"detail": "YouTube playlist import requires a YouTube playlist."},
                    status=400,
                )
            if not isinstance(videos, list) or (
                not videos and not is_youtube_playlist_import
            ):
                return Response({"videos": "Provide a non-empty list of videos."}, status=400)
            if any(not isinstance(item, dict) for item in videos):
                return Response({"videos": "Each playlist video must be an object."}, status=400)
            max_items = (
                settings.PLAYLIST_IMPORT_MAX_ITEMS
                if is_youtube_playlist_import
                else settings.PLAYLIST_BULK_MAX_ITEMS
            )
            if len(videos) > max_items:
                return Response(
                    {"videos": f"Bulk requests cannot contain more than {max_items} videos."},
                    status=400,
                )
            large_playlist = False
            if is_youtube_playlist_import:
                videos, large_playlist = filter_large_youtube_playlist_videos(
                    user=request.user,
                    videos=videos,
                    total_video_count=request.data.get("total_video_count", len(videos)),
                )
                if (
                    not large_playlist
                    and len(videos) > settings.PLAYLIST_BULK_MAX_ITEMS
                ):
                    return Response(
                        {
                            "videos": (
                                "Bulk requests cannot contain more than "
                                f"{settings.PLAYLIST_BULK_MAX_ITEMS} videos."
                            )
                        },
                        status=400,
                    )
            youtube_ids = [
                item.get("youtube_id")
                for item in videos
                if isinstance(item, dict)
            ]
            if len(youtube_ids) != len(set(youtube_ids)):
                return Response(
                    {"videos": "Duplicate YouTube IDs are not allowed within a single batch."},
                    status=400,
                )
            serializers = []
            for item in videos:
                serializer = AddPlaylistVideoSerializer(data=item)
                serializer.is_valid(raise_exception=True)
                serializers.append(serializer)
            created = []
            for serializer in serializers:
                video = serializer.save()
                position = serializer.validated_data.get("position")
                if position is None:
                    position = (
                        playlist.items.aggregate(position=Max("position"))["position"]
                    )
                    position = (position if position is not None else -1) + 1
                membership, was_created = PlaylistVideo.objects.update_or_create(
                    playlist=playlist,
                    video=video,
                    defaults={"position": position},
                )
                created.append({
                    "youtube_id": video.youtube_id,
                    "position": membership.position,
                    "created": was_created,
                })
            if large_playlist and not playlist.large_playlist_import:
                playlist.large_playlist_import = True
                playlist.save(
                    update_fields=("large_playlist_import", "updated_at")
                )
            if large_playlist:
                remove_unvisited_youtube_playlist_videos(
                    user=request.user,
                    playlist=playlist,
                )
            return Response(
                {
                    "videos": created,
                    "large_playlist": large_playlist,
                    "warning": (
                        "Playlist is large, so only visited videos were added."
                        if large_playlist
                        else None
                    ),
                },
                status=201,
            )

        serializer = AddPlaylistVideoSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        video = serializer.save()
        last_position = playlist.items.aggregate(position=Max("position"))["position"]
        membership, created = PlaylistVideo.objects.get_or_create(
            playlist=playlist,
            video=video,
            defaults={"position": (last_position if last_position is not None else -1) + 1},
        )
        return Response(
            {"youtube_id": video.youtube_id, "position": membership.position},
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )

    @transaction.atomic
    def delete(self, request, pk, youtube_id):
        playlist = get_object_or_404(
            Playlist.objects.select_for_update().filter(
                user=request.user,
                deleted_at__isnull=True,
            ),
            pk=pk,
        )
        membership = PlaylistVideo.objects.filter(
            playlist=playlist,
            video__youtube_id=youtube_id,
        ).first()
        if membership is None:
            return Response(status=status.HTTP_404_NOT_FOUND)
        membership.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
