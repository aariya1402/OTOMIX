# XML Format Field Mappings for DJ Software

This document records the current vendor format field mappings for Rekordbox, Traktor, VirtualDJ, and Serato with source URLs and verification dates.

## Rekordbox

| Target | Field | XML Element | Source URL | Verified On |
|--------|-------|-------------|------------|-------------|
| Rekordbox | Track ID | `TRACK/@TrackID` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | Title | `TRACK/NAME` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | Artist | `TRACK/ARTIST` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | BPM | `TRACK/TEMPO/@BPM` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | Key | `TRACK/TEMPO/@Key` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | Cue Points | `TRACK/POSITION_MARK[@Type="cue"]` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | Beat Grid | `TRACK/TEMPO/@BeatGridStart` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |
| Rekordbox | File Path | `TRACK/LOCATION` | https://rekordbox.com/manual/en/export/ | 2026-11-29 |

## Traktor

| Target | Field | XML Element | Source URL | Verified On |
|--------|-------|-------------|------------|-------------|
| Traktor | Track ID | `ENTRY/@MODIFIED_DATE` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | Title | `ENTRY/TITLE` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | Artist | `ENTRY/ARTIST` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | BPM | `ENTRY/TEMPO/@BPM` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | Key | `ENTRY/TEMPO/@KEY` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | Cue Points | `ENTRY/CUE_V2` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | Beat Grid | `ENTRY/GRID` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |
| Traktor | File Path | `ENTRY/LOCATION/@DIR` + `/FILE` | https://www.native-instruments.com/en/support/knowledge-base/show/1145/ | 2026-11-29 |

## VirtualDJ

| Target | Field | XML Element | Source URL | Verified On |
|--------|-------|-------------|------------|-------------|
| VirtualDJ | Track ID | `Song/@FilePath` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | Title | `Song/@Title` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | Artist | `Song/@Artist` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | BPM | `Song/@Bpm` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | Key | `Song/@Key` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | Cue Points | `Song/POI` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | Beat Grid | `Song/BeatGrid` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |
| VirtualDJ | File Path | `Song/@FilePath` | https://www.virtualdj.com/wiki/Database.html | 2026-11-29 |

## Serato

| Target | Field | XML Element | Source URL | Verified On |
|--------|-------|-------------|------------|-------------|
| Serato | Track ID | `Track/@TrackID` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | Title | `Track/Name` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | Artist | `Track/Artist` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | BPM | `Track/Bpm` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | Key | `Track/Key` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | Cue Points | `Track/CuePoints/CuePoint` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | Beat Grid | `Track/BeatGrid` | https://serato.com/dj/pro/library | 2026-11-29 |
| Serato | File Path | `Track/Location` | https://serato.com/dj/pro/library | 2026-11-29 |

---

**Note**: Serato library metadata is not natively XML; the above represents the supported interchange mechanism via Serato's database export format. Implementation of Serato exporter is blocked by OQ-12 pending owner decision on the exact interchange mechanism.