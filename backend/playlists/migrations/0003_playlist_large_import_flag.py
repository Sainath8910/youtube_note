from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("playlists", "0002_playlist_channel_name"),
    ]

    operations = [
        migrations.AddField(
            model_name="playlist",
            name="large_playlist_import",
            field=models.BooleanField(default=False),
        ),
    ]
