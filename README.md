# Lost Cow of Tarkov

A quest map and raid planner for Escape from Tarkov. Add your quests by name or import them from the game's log files, and every step shows up as a numbered marker on one map.

**[Open the map](https://kumuii.github.io/lost-cow-of-tarkov/)** (free, no account needed)

![A raid plan on Customs: the packing list and quests on the left, numbered markers on the map](docs/screenshot.jpg)

## What it does

- **Quest markers** on 10 maps, with floors, extracts, keys and items to bring
- **The whole quest at once**: open a quest to see all its steps on every map, what to hand in and what it opens
- **Raid suggestions**: which quests fit together on one map, how close their markers are, and what they open next
- **My raid**: pick a few quests, see only those, and get one packing list with counts
- **PMC spawns**: press the one you spawned at to see how far away the closest others are
- **Don't sell**: found-in-raid items your unfinished quests still need, from rare to common
- **History**: finished quests leave the list and can be put back
- **Own quests**: add your own steps and markers for quests the database doesn't have
- Season, PvP and PvE, each with its own progress

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing to install.

```
npm start
```

Then open http://localhost:8765.

## Where progress is saved

Progress is saved in your browser. Clearing the browser's website data deletes it, so the page has three ways to keep it safe:

- **Download backup** saves a file you can restore later
- **Copy backup code** moves your progress to another device
- **Save to a file automatically** updates a file on your computer after every change (Chrome and Edge)

## Importing from the game

Choose the `Logs` folder inside your Tarkov folder. The page reads quest events (started, failed, finished) from the log files in your browser. Nothing is uploaded, and the game itself is not touched.

This only reads text files the game writes. Battlestate Games has not officially approved it, so use it at your own judgement.

## Quest data

Quests, items and positions come from [tarkov.dev](https://tarkov.dev).

```
npm run data    # refresh quests and items
npm run maps    # also refresh the map drawings
npm test
```

On GitHub, `.github/workflows/site.yml` refreshes the data every day and publishes the page with GitHub Pages. Turn it on under Settings > Pages > Source: GitHub Actions.

## Known limits

- The Lab, The Labyrinth and Icebreaker have no usable map drawing yet
- Event quests are often missing from the database
- Raid suggestions use straight-line distances. They don't know about walls, bosses, spawns or trader levels
- Which PMC spawns are taken or blocked in a raid isn't publicly known, so the map only shows how close they are
- Only some quests list what they need first, so "opens next" is not complete
- "Don't sell" is sorted by the normal PvP flea market price, as a stand-in for rarity

## Licence and credits

- Code: MIT, see [LICENSE](LICENSE)
- Map drawings in `maps/`, also seen in the screenshot: [Shebuka and contributors](https://github.com/the-hideout/tarkov-dev-svg-maps), [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Not for commercial use, and their authors don't allow them in cheats, radars, ESP or automation
- Quest data and map alignment: [tarkov.dev](https://github.com/the-hideout/tarkov-dev) (MIT)
- Map display: [Leaflet](https://leafletjs.com)

This is a fan project. It is not affiliated with or endorsed by Battlestate Games. Escape from Tarkov and its content belong to Battlestate Games.
