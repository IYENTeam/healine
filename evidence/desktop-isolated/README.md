# Desktop isolation evidence

These eight original captures came from a local Chromium 1440 x 900 run with light and dark themes. The run used healine `3e51928` and ptbook `7563893`, mock sign-in, and synthetic coaching responses. It did not use production data or contact a live staging service.

| Scenario | Light | Dark |
| --- | --- | --- |
| Invalid card name/props and slot fallback | [PNG](light-fallback.png) | [PNG](dark-fallback.png) |
| `NOT_CONNECTED` fixture | [PNG](light-unconnected.png) | [PNG](dark-unconnected.png) |
| `UPSTREAM_ERROR` fixture | [PNG](light-failed.png) | [PNG](dark-failed.png) |
| Measured-format synthetic sleep and adjusted plan | [PNG](light-measured.png) | [PNG](dark-measured.png) |

The file names identify the turn after which each viewport was captured. The fixed viewport can clip the latest reply; the browser assertions, not the captures alone, checked the full card text and conversation order. The local ptbook MCP test separately confirmed a new plan changed from 9 to 7 sets. These are not evidence of live data retrieval or live model generation of the intensity suggestion.
