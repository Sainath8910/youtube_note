"""
URL configuration for config project.

The `urlpatterns` list routes URLs to views. For more information please see:
    https://docs.djangoproject.com/en/6.1/topics/http/urls/
Examples:
Function views
    1. Add an import:  from my_app import views
    2. Add a URL to urlpatterns:  path('', views.home, name='home')
Class-based views
    1. Add an import:  from other_app.views import Home
    2. Add a URL to urlpatterns:  path('', Home.as_view(), name='home')
Including another URLconf
    1. Import the include() function: from django.urls import include, path
    2. Add a URL to urlpatterns:  path('blog/', include('blog.urls'))
"""

from django.contrib import admin
from django.urls import include, path, re_path

from .views import dashboard, health

urlpatterns = [
    path("api/health/", health, name="health"),
    path("admin/", admin.site.urls),
    path("api/users/", include("users.urls")),
    path("api/folders/", include("folders.urls")),
    path("api/notes/", include("notes.urls")),
    path("api/videos/", include("videos.urls")),
    path("api/playlists/", include("playlists.urls")),
    path("api/sync/v1/", include("sync_bridge.urls")),
    path("", dashboard, name="dashboard"),
    re_path(
        r"^(?!admin(?:/|$)|api(?:/|$)|static(?:/|$)).*$",
        dashboard,
        name="dashboard-spa-fallback",
    ),
]
