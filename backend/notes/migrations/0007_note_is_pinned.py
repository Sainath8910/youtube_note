from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("notes", "0006_note_source_title_note_source_url"),
    ]

    operations = [
        migrations.AddField(
            model_name="note",
            name="is_pinned",
            field=models.BooleanField(db_index=True, default=False),
        ),
    ]
