# VSRG Skin Editor

https://rephyr.github.io/vsrg-skin-editor/

Edit osu!mania skins and Etterna noteskins, and turn one into the other. 4K. Runs in the browser; your files stay on your computer.

![The editor with DivideByZero open](docs/screenshot.png)

- Opens an `.osk`, a `.zip`, a skin folder, or the whole `NoteSkins` folder.
- Change colour, size, rotation and pictures for all columns, one column or one snap, with a moving preview.
- Drag the receptors, judgement and combo where you want them.
- Every position is shown as osu!'s number and Etterna's number. Change one and the other follows.
- What can't be carried over is listed, with the closest thing to do instead.

## Installing the result

**osu!**: open the `.osk` with osu!. Scroll speed is not part of a skin, so set that yourself.

**Etterna**: unpack the `.zip` into the Etterna folder. A noteskin can't hold sizes and positions. They are in the `numbers.txt` in the `.zip`, for the Til Death theme.

## The numbers

Both games use a screen 480 units high. Downscroll:

| | osu! | Etterna (Til Death) |
|---|---|---|
| Arrow size | `ColumnWidth` = w | Receptor Size = w / 64 × 100 % |
| Middle of the receptors, y | `HitPosition` = y + arrow height / 2 − late | `NotefieldY` = y − 240 − 164 × size |
| Arrows late by | part of `HitPosition` | Visual Delay |
| Judgement | `ScorePosition` | `JudgeY` = ScorePosition − 240 |
| Combo | `ComboPosition` (middle) | `ComboY` = ComboPosition + digit height / 2 − 240 (lower edge) |
| Scroll speed, units per second | 402 × speed / 11.485 | C-Mod / 60 × 64 × size |

## What does not carry over

- osu! has one arrow picture per column, so snap colours are lost. You pick which colour each column gets. The other way, the editor can make snap colours.
- Patterns on Etterna holds become straight lines in osu!.
- Mines, rolls, lifts and receptor animations have no place in osu!mania.
- Stage pictures, column lights, combo digits and hit sounds have no place in a noteskin.

## How it works

A noteskin is a Lua program. The editor runs it in [Fengari](https://fengari.io) with stand-ins for Etterna's functions, without access to files or the page, and records what it would draw. `common`, `default` and `DivideByZero` from [Etterna](https://github.com/etternagame/etterna) (MIT, licence in the zip) are included, because most noteskins are built on them.

Saving for the game a skin came from keeps everything that was not edited.

Converted noteskins were checked in Etterna 0.75.1, upscroll and downscroll. The osu! side follows osu!lazer's source.

## Work on it

```sh
npm install
npm run dev
npm test
npm run build
```
