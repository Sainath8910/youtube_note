from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework.test import APITestCase

from .models import Folder


class FolderUpdateTests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username="folder-user",
            password="test-password",
        )
        self.client.force_authenticate(self.user)

    def test_patch_updates_description_and_moves_folder(self):
        destination = Folder.objects.create(user=self.user, name="Destination")
        folder = Folder.objects.create(
            user=self.user,
            name="Folder",
            description="Old description",
        )

        response = self.client.patch(
            reverse("folder-detail", args=[folder.pk]),
            {"description": "Updated description", "parent": destination.pk},
            format="json",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["description"], "Updated description")
        self.assertEqual(response.data["parent"], destination.pk)
        folder.refresh_from_db()
        self.assertEqual(folder.description, "Updated description")
        self.assertEqual(folder.parent_id, destination.pk)

    def test_patch_rejects_moving_folder_into_its_descendant(self):
        folder = Folder.objects.create(user=self.user, name="Folder")
        child = Folder.objects.create(
            user=self.user,
            name="Child",
            parent=folder,
        )

        response = self.client.patch(
            reverse("folder-detail", args=[folder.pk]),
            {"parent": child.pk},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("parent", response.data)
        folder.refresh_from_db()
        self.assertIsNone(folder.parent_id)

    def test_patch_rejects_duplicate_name_at_destination(self):
        destination = Folder.objects.create(user=self.user, name="Destination")
        folder = Folder.objects.create(user=self.user, name="Folder")
        Folder.objects.create(
            user=self.user,
            name="Folder",
            parent=destination,
        )

        response = self.client.patch(
            reverse("folder-detail", args=[folder.pk]),
            {"parent": destination.pk},
            format="json",
        )

        self.assertEqual(response.status_code, 400)
        self.assertIn("name", response.data)
        folder.refresh_from_db()
        self.assertIsNone(folder.parent_id)
