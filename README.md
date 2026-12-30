# Day Off Pilot for Obsidian

Show public holidays, school holidays and working days in your notes, for 37 countries and their regions.

## Install

In Obsidian, open Settings, Community plugins, and search for **Day Off Pilot**. If it is not listed there yet, install it by hand: download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/dayoffpilot/obsidian-day-off-pilot/releases/latest) into the folder `.obsidian/plugins/day-off-pilot` of your vault, then restart Obsidian and switch the plugin on.

## Set up

Open the plugin's settings and choose your country and, if it has them, your region.

## Use

A `day-off` code block shows a list that stays up to date:

````markdown
```day-off
place: DE-BY
year: 2027
show: school
```
````

| Line | Meaning | Without it |
|---|---|---|
| `place` | country or region code, such as `PL` or `DE-BY` | the place from the settings |
| `year` | the year | this year |
| `show` | `holidays` or `school` | `holidays` |
| `language` | `local` or `en` | the choice in the settings |

To count working days, give two dates:

````markdown
```day-off
place: PL
from: 2027-11-01
to: 2027-11-30
```
````

Four commands put a list into the note as plain text: **Insert public holidays of this year**, **Insert public holidays of next year**, and the same two for school holidays.

## Network use

The plugin loads the holiday data of the country you choose from `dayoffpilot.com`, at most once a week per country, and keeps a copy in your vault so it also works offline. The request contains only the country code. Nothing from your notes is sent, and there is no telemetry.

## Licence

The code is MIT. The data is by [Day Off Pilot](https://dayoffpilot.com/data/), CC BY-SA 4.0, and builds on the open-source date-holidays project. Found a wrong date? Write to contact@dayoffpilot.com.
