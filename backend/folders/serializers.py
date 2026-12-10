from rest_framework import serializers

from .models import Folder


class FolderSerializer(serializers.ModelSerializer):
    name = serializers.CharField(
        max_length=255,
        allow_blank=False,
        trim_whitespace=True,
    )
    parent = serializers.PrimaryKeyRelatedField(
        queryset=Folder.objects.none(),
        allow_null=True,
        required=False,
    )

    class Meta:
        model = Folder
        fields = [
            "id",
            "sync_uuid",
            "name",
            "description",
            "parent",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["id", "sync_uuid", "created_at", "updated_at"]
        validators = []

    def get_fields(self):
        fields = super().get_fields()
        request = self.context.get("request")
        if request is not None and request.user.is_authenticated:
            fields["parent"].queryset = Folder.objects.filter(
                user=request.user,
                deleted_at__isnull=True,
            )
        return fields

    def validate(self, attrs):
        request = self.context["request"]
        parent = attrs.get(
            "parent",
            self.instance.parent if self.instance is not None else None,
        )
        parent_id = getattr(parent, "pk", None)
        name = attrs.get(
            "name",
            self.instance.name if self.instance is not None else None,
        )

        if self.instance is not None and parent is not None:
            visited = set()
            current = parent
            while current is not None:
                if current.pk == self.instance.pk or current.pk in visited:
                    raise serializers.ValidationError(
                        {"parent": "A folder cannot be moved inside itself."}
                    )
                visited.add(current.pk)
                current = current.parent

        if name is None:
            return attrs

        folders = Folder.objects.filter(
            user=request.user,
            parent_id=parent_id,
            name=name,
            deleted_at__isnull=True,
        )
        if self.instance is not None:
            folders = folders.exclude(pk=self.instance.pk)
        if folders.exists():
            location = "root" if parent_id is None else "sibling"
            raise serializers.ValidationError(
                {"name": f"A {location} folder with this name already exists."}
            )
        return attrs


class FolderDetailSerializer(FolderSerializer):
    breadcrumbs = serializers.SerializerMethodField()

    class Meta(FolderSerializer.Meta):
        fields = [*FolderSerializer.Meta.fields, "breadcrumbs"]

    def get_breadcrumbs(self, folder):
        chain = []
        current = folder
        while current is not None:
            chain.append({"id": current.pk, "name": current.name})
            if current.parent_id is None:
                break
            current = Folder.objects.filter(
                pk=current.parent_id,
                user_id=folder.user_id,
            ).only(
                "id",
                "name",
                "parent_id",
                "user_id",
            ).first()
        return list(reversed(chain))
