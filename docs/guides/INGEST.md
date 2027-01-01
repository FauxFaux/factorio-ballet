# INGEST.md

How to research the game data when adding a new attribute to `static.json`. `CLAUDE.md` records the
rules the ingest already encodes; this is the map of the source material and the method for
extending it.

## The dumps

`scripts/ingest-data.ts` reads a Factorio user directory's `script-output/`. Several exist on this
machine; they are not interchangeable, and the checked-in `src/assets/dataset/bobang/static.json`
comes from one specific pack:

| `APP=`                     | modpack                    | raw recipes | note                            |
| -------------------------- | -------------------------- | ----------- | ------------------------------- |
| `~/ins/factorio-2-73-ab`   | Bob's + Angel's (+reskins) | 2621        | **the checked-in dataset**      |
| `~/.factorio`              | Space Age, no other mods   | 659         | vanilla reference               |
| `~/ins/factorio-2-0-72`    | pyanodons                  | 11612       | stress test for scale           |
| `~/ins/factorio-2-0-72-py` | pyanodons                  | 11612       | same pack                       |
| `~/ins/factorio/2.1.19`    | Space Age 2.1.19           | 662         | `src/assets/dataset/space-age/` |

To regenerate the Space Age dataset, run
`APP=~/ins/factorio/2.1.19 OUTPUT_DIR=src/assets/dataset/space-age node scripts/ingest-data.ts`.
This writes `static.json`, the separate `recipes.json`, and `progression.json`. Copy that export's
`icons.json` to the same directory and encode its existing `icons.png` as `icons.avif` with
`avifenc -s 0 -q 50 --qalpha 20`; Space Age uses one sheet. Factorio 2.1 writes recipe `categories`
and product `independent_probability`, `shared_probability`, and `extra_count_fraction`. The hidden
generated recycling recipes are executable and must be kept.

`~/code/factorio-raw-types/raw-110/` and `raw-script-output/` are that package's own small samples
(212 and 681 recipes); useful for a quick shape check, not for regenerating.

Identify a pack from `$APP/mods/mod-list.json`. Confirm you regenerated from the right one by the
counts the script prints — the checked-in file is `Recipes: 2330`, `Machines: 161`,
`Resources: 1761`, `Modules: 20`.

## What a `script-output/` holds

- `data-raw-dump.json` — the whole of `data.raw` after mods load, ~59 MB.
- `*-locale.json` — the game's own resolved names and descriptions, keyed by prototype id, one file
  per locale namespace. The filename prefix _is_ the `type` argument to `resolveLocale`: `item`,
  `fluid`, `recipe`, `entity`, `technology`, `equipment`, `tile`, `quality`, `recipe-category`,
  `item-group`, `virtual-signal`, `shortcut`, and a few more. Items of every subtype (modules, ammo,
  tools…) share the one `item` namespace; machines are entities, so they resolve against `entity`.
- Per-type directories of one PNG per prototype (`item/`, `recipe/`, `entity/`, `fluid/`,
  `technology/`, …) — this is the only icon artwork the game exports. If a `script-output/` also
  holds `icons.png` / `icons.json`, those were packed afterwards by the tool in [Icons](#icons), not
  written by the game. The ingest reads none of them.
- `mod-settings-dump.json`, and `../mods/mod-list.json` alongside.

## Researching the dump

Do not `grep` or `cat` it. Load it in Node and probe:

```bash
node --max-old-space-size=4096 -e "
const d = require('$APP/script-output/data-raw-dump.json');
console.log(JSON.stringify(d.module['speed-module-3']));
"
```

**To find which prototype types carry a field**, scan every `data.raw` key rather than guessing.
This is how `ITEM_KEYS` and `MACHINE_KEYS` were arrived at, and it is the first thing to run for any
new attribute:

```js
for (const [key, protos] of Object.entries(d)) {
  if (typeof protos !== "object" || !protos) continue;
  const n = Object.values(protos).filter((p) => p && p.crafting_categories).length;
  if (n) console.log(key, n, "/", Object.keys(protos).length);
}
```

**Probe the value distribution before you add a schema field.** `AssemblingMachinePrototype`
documents `ingredient_count`, but no machine in the Bob's/Angel's pack sets it, so `Machine` does
not carry it. Conversely, a field being unused _here_ does not mean it is unused generally — module
`limitation` is empty in this pack but is how 1.1 restricted productivity modules to intermediates
(see [modules](#notes-for-modules-and-beacons)). Prefer a comment noting the case over silently
assuming it away.

**Beware the difference between "set" and "true".** 442 recipes set `allow_productivity`; only 420
set it to `true`.

## Verifying a regeneration

Re-running the ingest must not disturb the fields already in the file. Diff old against new with the
new keys stripped — anything but `0` means you used a different dump:

```js
const a = require("./src/assets/dataset/bobang/static.json"),
  b = require("./static.json");
const strip = (r) => {
  const { categories, ...rest } = r;
  return JSON.stringify(rest);
};
console.log(
  Object.keys(a.recipes).filter((k) => strip(a.recipes[k]) !== strip(b.recipes[k] ?? {})).length,
);
```

Every cross-reference the ingest introduces should print a completeness check, so a wrong assumption
shows up as a number rather than a missing icon three screens later. There are four so far: dangling
resource refs (catches an `ITEM_KEYS` gap), recipe categories with no machine (catches over-eager
`hidden` filtering), modules with no item, and modules no machine will take (catches reading
`allowed_module_categories` as a list to enumerate rather than a restriction). Each prints nothing
when it is happy. Add the equivalent for whatever you introduce.

## Icons

The spritesheet is built from the game's per-prototype PNGs by
**`../factorio-raw-types/scripts/sprite-sheet.ts`** — no script in _this_ repo produces it:

```bash
cd ../factorio-raw-types
npm run generate-sprites -- ~/ins/factorio-2-73-ab/script-output   # writes icons.png + icons.json there
avifenc -s 0 -q 50 --qalpha 20 <that>/icons.png src/assets/icons.avif
```

(`npm run import-sprites` chains those two, but hardcodes `~/.factorio/script-output` and the
raw-types repo's own `data/` output, so it is not the path for regenerating this app's assets.)

It resizes each PNG to 32×32 (contain, transparent background), deduplicates tiles by SHA-512 of the
raw RGBA, and packs them into a near-square grid — hence `src/assets/icons.avif` being 2048×2048, a
64×64 grid of 32px cells, with `icons.json` holding 4617 keys over only 3091 distinct cells
(`recipe:speed-module-3` and `craft:speed-module-3` are both `[64, 32]`).

**The checked-in `icons.json` predates a key-scheme change, so regenerating today will not drop
in.** Our file has exactly two namespaces: `craft:<name>` covering items **and** fluids, and
`recipe:<name>`. `factorio-raw-types` commit `9460547` ("icons types / icons keys", 2026-07-27 — one
day after these assets were generated) split that into the `entity:` / `fluid:` / `item:` /
`recipe:` / `tech:` scheme now declared by its `src/icons.ts`. A regeneration therefore means
updating the lookups in `components/icon.tsx`, `components/resource.tsx` and `components/recipe.tsx`
to match.

The upside of doing so: the current scheme emits `entity:` icons, which the `craft:`-era sheet has
none of. That is why `character` has no icon today and borrows light armour's via
`MACHINE_ICON_STANDIN` in `components/recipe.tsx` — a regeneration would give it, and every other
machine, its real entity artwork and make the standin unnecessary.

Until then you cannot mint a key from within this repo, so check coverage before designing any UI
around a new prototype kind:

```js
const icons = require("./src/assets/icons.json");
console.log(Object.keys(d.module).filter((n) => !icons["craft:" + n]));
```

## Notes for modules and beacons

Modules and beacons are both ingested. Measured against the Bob's/Angel's pack:

- **`data.raw.module`** — 30 prototypes, none hidden. Carries `category` (a `module-category` id),
  `tier`, and `effect` as a record of `speed` / `productivity` / `consumption` / `pollution` /
  `quality` multipliers (e.g. speed module 3 is `{speed: 0.4, consumption: 0.7, quality: -0.3}`). 20
  change speed, productivity, or energy consumption and are kept as `StaticData.modules`. The five
  efficiency modules are retained for fuel accounting but are not offered by the throughput-only
  module picker. Ten pollution-only modules are dropped. The effect values arrive with the mods'
  float noise (`0.30000000000000004`) and are rounded to 4dp like everything else.
- `limitation` / `limitation_blacklist` — the per-recipe whitelist, and how 1.1 kept productivity
  modules on intermediates — are unused in this pack, and 2.0 moved that decision to the recipe as
  `allow_productivity`. `factorio-raw-types` does not declare them either, so they are not ingested;
  a pack which used them would need `Module`'s doc comment revisited. `maximum_productivity` appears
  on no recipe here, so the game's +300% cap is never the binding one and is not modelled.
- Modules are items, so they are already in `resources` with names, stack sizes, and icons — and
  `Module` is keyed by that same bare prototype name, carrying nothing the item already has. The
  ingest checks every module has its item. The spritesheet covers all 30 as `craft:<name>`, so a
  module picker can show icons today.
- **`data.raw['module-category']`** — `productivity`, `speed`, `efficiency`, `pollution-clean`,
  `pollution-create`, `god`, `angels-bio-yield`. Nothing has category `god` here.
- **Machines** carry `moduleSlots`, and now `allowedEffects` / `allowedModuleCategories`. Both are
  **absent for "no restriction"**, and the second one is why: no machine's whitelist names
  `angels-bio-yield`, and the twelve Angel's farms which name no whitelist are the only place those
  five modules can go. Miss that and a quarter of the modules we keep are dead.
  `effect_receiver.base_effect.productivity` is ingested as `Machine.baseProductivity`, separate
  from module effects. The Bob's/Angel's pack has no nonzero machine base productivity; Space Age
  2.1.19 has exactly three machines at +50%: biochamber, foundry, and electromagnetic plant. Their
  built-in bonus applies even when a recipe disallows productivity modules. Other receiver fields,
  including `uses_module_effects` (false on four slotless Bob's/Angel's machines), are not ingested.
- The two restrictions do not work the same way. `allowed_module_categories` refuses the module;
  `allowed_effects` **ignores the effects not in it** and takes the module regardless. That has to
  be so: 143 machines allow productivity but not quality, and speed modules — which carry a quality
  malus — go in all of them, exactly as they do in the game.
- **`data.raw.beacon`** — `beacon`, `bob-beacon-2`, `bob-beacon-3`, with `module_slots` 2/4/6 and
  `distribution_effectivity` 1.5 throughout. Beacons have no `crafting_categories`, so they are not
  machines under the current model and have their own record: `StaticData.beacons`, keyed by
  prototype id, with the slots, the effectivity, the placing item and the same two absent-means-all
  restriction lists a machine carries. Every one of them allows `speed` and not `productivity`,
  which is the game's rule about what goes in a beacon, as data rather than as an app's assumption.
- **`profile` is the transmission penalty, and it is not ingested — it is checked.** 2.0 does not
  compute `1 / sqrt(n)`: each beacon carries a 100-entry `profile` whose `n`th value is what each of
  `n` beacons transmits, and the app applies the square root the wiki describes
  (`docs/beacons.wiki`). All three beacons here ship the vanilla profile, which _is_ that square
  root to 4dp, so `checkBeacons` asserts the two agree rather than shipping 300 numbers to
  interpolate between. A mod with a flatter profile would make us overstate a beaconed row, so the
  check is the thing that has to fire, not the field that has to exist. `beacon_counter` (`total` /
  `same_type`) and the quality bonus fields are not modelled at all: this app has no floor plan to
  count beacons on and no quality mode.
- **Recipes** carry `allow_productivity`, which gates whether productivity applies at all — a
  minority of recipes (420 true of 2621 raw; 335 of the 2330 live ones), so a UI that assumes
  otherwise will overstate throughput badly. This one is ingested, as `Recipe.allowProductivity`,
  emitted only when true: the game's default is off and the 17 live recipes setting it explicitly
  false mean the same thing as the 1978 leaving it unset. `allow_quality` (333) and
  `allow_decomposition` (669) are also present, and are not.
- **Results** carry `ignored_by_productivity`: how much of that result the bonus is _not_ paid on,
  which is the catalyst rule and is now ingested as `Product.ignoredByProductivity` (emitted only
  when non-zero; 208 live results carry it). Its sibling `ignored_by_stats` is a production-graph
  display flag and is not ingested. `extra_count_fraction`, which would also move a rate, is on no
  result here.
- **Do not derive the catalyst share from "the resource is on both sides" — and do not trust the
  field blindly either.** Both halves of that matter:
  - Deriving it would miss most of them. 109 of the 208 name a resource the recipe does not take at
    all, because a catalyst can go in as one thing and come back as another:
    `angels-milling-drum-lubricated` in and `angels-milling-drum` out, `angels-catalyst-metal-red`
    in and `angels-catalyst-metal-carrier` out, molten tin in and tin _ingots_ out of
    `angels-plate-glass-3`. Nor is the share bounded by either amount: `angels-fish-keeping-3` takes
    four rays, returns one and ignores three, so `productAmount` clamps the paid part at zero.
  - Trusting it blindly is what 1.1 would have punished. In `../factorio-raw-types/raw-110/`,
    `kovarex-enrichment-process` and `coal-liquefaction` state **no `catalyst_amount` at all**,
    though the game pays no productivity on the 40 uranium-235 kovarex hands back: 1.1's engine
    derived the catalyst from the ingredients, so the data stage said nothing and a calculator had
    to work it out itself. 2.0 renamed the field and the recipes state it — this pack's kovarex says
    40 — but that is a convention of the recipes, not a guarantee of the format.
  - So it is checked, in `checkCatalysts` and again in `test/flow.test.ts` over the shipped file:
    every product which is also an ingredient of a recipe allowing productivity must state a share
    equal to `min(in, out)`. 29 pairs here, 0 failures. If a pack ever reports failures, the fix is
    to derive the share in `toProd`, and that report is the evidence which justifies it. The other
    78 pairs are on recipes which disallow productivity, so nothing pays a bonus and what the field
    says cannot matter; eight of those state nothing at all (`angels-heavy-water-cooling` and
    friends: 200 water in, 200 out), which is exactly the shape that would bite if such a recipe
    ever allowed productivity.
- The recipe gate and the machine gate never disagree in this pack: every machine which refuses the
  productivity effect only runs recipes which disallow productivity anyway. `test/modules.test.ts`
  says so, so a future pack breaking that is a failing test rather than a wrong number.

## Notes for entity geometry and chart colours

- `StaticData.entities` contains every non-hidden prototype in the dump with a `collision_box` (970
  in the checked-in pack), not a maintained list of prototype types. That makes imported blueprint
  rendering aware of containers, poles, inserters, splitters and modded entity types as well as the
  production machines already modelled elsewhere.
- Footprints use the same rule as machines: take the collision-box span and round upward to whole
  tiles. Prototypes without a collision box have no footprint to ingest and remain unknown to the
  blueprint preview.
- The chart colour for a player-owned blueprint entity is its `friendly_map_color`, falling back to
  `map_color`, then the entries for its prototype type in
  `utility-constants.chart.default_friendly_color_by_type` / `default_color_by_type`, then
  `default_friendly_color`. Factorio accepts colour channels in either 0–1 or 0–255 form — this dump
  uses both — so the ingest normalizes every RGB channel to 0–1. The packed record stores the size
  as `[width, height]` and colour as six lowercase hexadecimal digits without `#`; decoding restores
  the named size fields and numeric RGB tuple used by the application.

### Assembler fluid boxes and recipe connections

Do not treat an assembler's pipe positions as one untyped set. There are three nested relationships
in the prototype data, and a fourth link from a recipe into them:

```text
recipe fluid ingredient/product --fluidbox_index--> machine fluid box
                                                    |-- production_type
                                                    `-- pipe connection(s)
                                                        |-- flow_direction
                                                        `-- position/direction
```

`FluidBox.production_type` describes how the owning crafting machine uses the whole box. Its values
are `input`, `output`, `input-output`, and `none`, with absent meaning `none`. A fluid box may have
several `pipe_connections`; those connections are alternative physical access points to the same
fluid, not separate recipe slots. Consequently, grouping must survive ingestion. Flattening the
connections first makes it impossible to tell, for example, that two ports expose one ingredient
slot rather than two independent ingredients.

Each `PipeConnectionDefinition.flow_direction` describes the allowed flow at that individual
physical port. It is `input`, `output`, or `input-output`, with absent meaning `input-output`. This
is more precise than the containing box's `production_type` for drawing a connection marker: use the
connection value to choose the marker's colour/direction, while retaining `production_type` for
recipe compatibility. The two values need not be identical. In the checked-in Bob's/Angel's dump,
the three Angel's electric boilers have an `input` fluid box whose two physical connections are
`input-output`.

Keep the connection's geometry beside its flow direction. `position` is relative to the entity
centre and `direction` is the direction in which the connection faces when the entity faces north;
Factorio rotates or mirrors the effective values with the entity. The type also permits four
orientation-specific `positions` instead of one `position` (the pumpjack is the documented example).
The current dump uses one array `position` for every crafting-machine connection, and
`machineFluidBoxes()` deliberately rejects the other form rather than silently dropping a port.

On the recipe side, a fluid ingredient or product may set `fluidbox_index`. The index is **1-based
and has separate input and output namespaces**: ingredient index 1 selects the first input fluid
box, while product index 1 selects the first output fluid box. It is not the raw zero-based array
offset in `fluid_boxes`. `input-output` boxes participate on the applicable side. The field defaults
to `0`, which means the recipe did not select a particular box; preserve that as unspecified rather
than converting it into an array index. Never infer the link from coordinates or from the order of
the flattened connections.

The representation needed by layout work is therefore shaped like this (names are illustrative, not
a committed schema):

```ts
interface MachineFluidBox {
  productionType: "none" | "input" | "output" | "input-output";
  connections: Array<{
    position: { x: number; y: number };
    direction: "north" | "east" | "south" | "west";
    flowDirection: "input" | "output" | "input-output";
  }>;
}

interface RecipeFluid {
  // Undefined means the raw value was absent/0; positive values remain 1-based.
  fluidboxIndex?: number;
}
```

Resolve a recipe onto a machine in two stages. First classify the recipe value as input
(`ingredients`) or output (`products`) and use its positive `fluidboxIndex` to select within that
side's ordered fluid-box list. Then expand the selected box to its physical `connections`. This lets
the planner answer both distinct questions: _which ports display input/output arrows?_ from
`flowDirection`, and _which ports carry this particular recipe fluid?_ from the recipe index,
production side, box grouping, and finally the box's connections.

The ingest implements this shape across the raw validators, recipe resource types, machine types,
and packed/decode data. `fluidBoxResources()` performs the side-specific recipe mapping for the
design view; unindexed fluids take the remaining boxes in recipe order. The ingest reports a
positive recipe index with no corresponding box on a machine in the recipe's categories. Tests cover
grouped connections, production and flow modes, and recipe-to-box assignment.

## Notes for inserters

Inserters need more than one prototype field before a blueprint generator can make a transfer-rate
guarantee. `data.raw.inserter` is the source; it is not among the machine types because it does not
carry `crafting_categories`.

- **`rotation_speed` is turns per game tick**, not degrees or radians per second. At the normal 60
  ticks/s, convert a raw value `r` to `60r` turns/s, `21,600r` degrees/s, or `120πr` radians/s. Thus
  the Space Age reference's `0.014` standard inserter is 0.84 turns/s (302.4°/s), and its `0.04`
  fast/bulk/stack inserters are 2.4 turns/s (864°/s). Keep the raw turns-per-tick value if modelling
  the game: rotation is tick-discrete, and a full pickup-and-drop turn must take an even number of
  ticks, so a nominal odd duration is rounded down to the next lower even duration.
  `extension_speed` is separately in tiles per tick and matters for non-default pickup/drop
  distances.
- **There is no `stack_size` or `inserter_stack_size` on an inserter prototype.** `hand_size`, when
  present, is arm artwork geometry, not the number of items it carries. The force's effective
  capacity comes from technology effects of type `inserter-stack-size-bonus` and
  `bulk-inserter-capacity-bonus`, so it cannot be recovered from the placed entity or from
  `data.raw.inserter` alone. Read the selected force's researched technologies (and any relevant
  quality/space-age rules) when evaluating a real blueprint.
- `bulk: true` opts into bulk hand-capacity mechanics. With no capacity research, ordinary inserters
  (burner, standard, long-handed, and fast) carry one item and a bulk inserter carries two. The
  capacity technology can make those hands 2, 3, 4, 8, 12, or other values depending on the force
  and game/mod version; those are runtime capacities, not prototype defaults to ingest. In the
  checked-in Bob's/Angel's dump, 4 of 12 inserter prototypes set `bulk`.
- Space Age's `stack-inserter` is also `bulk`, but has explicit `stack_size_bonus: 4`,
  `max_belt_stack_size: 4`, `grab_less_to_match_belt_stack`, and `wait_for_full_hand`. It therefore
  is not interchangeable with the ordinary bulk inserter: its base hand is six, it waits for a full
  hand, and it can create belt stacks. Those fields are absent from the checked-in non-Space-Age
  dump, so support for them must be optional.

The ingest preserves `rotation_speed`, `extension_speed`, pickup and insert positions, `bulk`, and
the Space Age-only stack fields in `StaticData.inserters`, rounding numeric floats to three
significant figures. It derives only an unresearched `baseStackSize`; do not emit one universal
researched `stackSize` unless the app also chooses and records a force/research state, otherwise it
would silently claim a throughput the saved game may not have. As with belts and beacons, an
inserter with no placing item is omitted: Bob's leaves the original `long-handed-inserter` entity
visible but repoints its item at `bob-red-inserter`, so a generated blueprint cannot construct the
orphan.

`StaticData.inserterCapacityBonuses` separately records the finite capacity-research unlocks as
`[complexity, ordinaryBonus, bulkBonus]`, in progress order. The two bonus numbers are the
cumulative bonus at that point, not the resulting hand size: select the final row at or below a
force's progress to model its research. Its complexity is the same technology-closure scale as
resources and recipes. Infinite research is omitted because it has no fixed one-time capacity
increase.

## Notes for belts

- **`data.raw['transport-belt']`** — 6 prototypes, none hidden, each placed by an item of its own
  id, all six covered by the spritesheet as `craft:<name>`. `speed` is **tiles per tick**: an item
  occupies a quarter of a tile along the lane it is on and a belt has two lanes, so items per second
  is `speed × 60 × 4 × 2` — yellow's `0.03125` is 15/s, bob's turbo `0.125` is 60/s. This is
  ingested as `StaticData.belts` / `Belt.itemsPerSecond`. Its `related_underground_belt` names the
  matching `underground-belt`, whose `max_distance` is ingested alongside it as
  `Belt.undergroundLength`: 7 for yellow, 11 for red. A belt is placed by an item, so its name,
  icon, stack size and complexity are already on the item.
- **Six other prototype types state a belt `speed`**: `underground-belt`, `splitter`, `loader`,
  `loader-1x1`, `linked-belt` and `lane-splitter` (25 prototypes between them here, `BELT_KEYS` in
  `scripts/raw-keys.ts`). They are the same tier's number written out per entity shape, so none of
  them is ingested — but nothing in the format says a mod could not slow a splitter below the belt
  feeding it, so `checkBelts` asserts every one of them matches some belt's speed. 0 off here.
  Angel's/Bob's adds a full basic/turbo/ultimate set of each, plus AAI's six `loader-1x1`s; the
  three vanilla `loader`s, `linked-belt` and `lane-splitter` are hidden, which is the game's own
  script-only content rather than a mod disabling anything.
- Belt throughput in the game is a lane-level thing — a belt half-fed carries half as much, and
  sideloading and undergrounds are where a real line loses its compression. `itemsPerSecond` is the
  fully compressed figure, which is the one a plan is checked against. Fluids do not travel this way
  at all; a barrel is an item like any other.

`FACTORIO.md` explains why productivity is one of the three things that make the maths hard; the
arithmetic over this data is `moduleEffects` and `productAmount` in `../../src/compute/flow.ts`.

## Notes for reactors and fuel cells

The item fuel fields are also ingested for burner crafting machines. `Resource.fuelValue` is in MJ,
`fuelCategories` is a list of category IDs (such as `chemical`), and `burntResult` is an `item:`
resource ID when present. Factorio 2.1 exports item `fuel_categories`. Older dumps use
`fuel_category`. The packed data stores a single category as a string and multiple as an array.
`Machine.burner` holds crafting `energy_usage` in MW, burner `effectivity`, and the accepted
`fuel_categories` as strings. The game's defaults are 100% effectivity and `["chemical"]`. In this
pack, nine live crafting machines have burner sources, all at 100% effectivity; 17 live item fuels
belong to `chemical`. `angels-blast-furnace-3` uses 0.25 MW and `angels-solid-carbon` provides 3 MJ,
so one carbon lasts 12 seconds while crafting before module energy effects. The ingest checks every
spent result has an item and every burner fuel category has a live item fuel.

The module ingest also keeps `effect.consumption` as a fraction. The current throughput calculation
still uses only speed and productivity; it does not yet add fuel to recipe or cell flows.

- **`data.raw.reactor`** — 8 live prototypes in this pack. Their continuous input power is
  `consumption` (`"54MW"` on `nuclear-reactor`), the fraction of that input emitted as heat is
  `energy_source.effectivity` (1 when absent), and `neighbour_bonus` multiplies heat output per
  connected operating neighbour. The accepted item fuels are `energy_source.fuel_categories`,
  matched against any of an item's fuel categories. The burner source defaults to the `chemical`
  category when its list is absent.
- **Fuel cells are item prototypes**, and carry `fuel_value` (`"2GJ"` on `uranium-fuel-cell`) and
  `burnt_result` (`depleted-uranium-fuel-cell`). Ten items in the raw dump have a spent result, but
  five are disabled Bob's variants; the five live ones are uranium-235, Angel's uranium-234,
  mixed-oxide, thorium and deuterium cells.
- **Cell consumption is energy divided by input power.** A 2 GJ cell in the pack's 54 MW uranium
  reactor lasts `2000 MJ / 54 MJ/s = 37.037 s`; the same cell in Angel's 160 MW fast burner reactor
  lasts 12.5 s. Its 25% `effectivity` makes the latter's base heat output 40 MW but does not make it
  consume fuel at 40 MW. `neighbour_bonus` likewise adds heat without consuming more fuel. Neither
  belongs in the current material-flow model.
- This factorises exactly into the existing recipe/machine arithmetic. Each synthetic fuel-cell
  recipe has `duration = fuel_value` in MJ, each promoted reactor has `speed = consumption` in MW,
  and `duration / speed` is seconds per cell. Categories are `synthetic-reactor:<fuel-category>`, so
  one uranium recipe can run in both the uranium and fast burner reactors while thorium and
  deuterium remain on their own reactors.
- Only burner reactors matched to live item fuels with a `burnt_result` are emitted: 5 recipes over
  4 reactors in this pack. The two Bob's chemical burner reactors consume ordinary fuels without a
  spent product, and the two fluid reactors use a fluid energy source; both are heat-production
  models rather than the item conversion in scope here. `scale_energy_usage` and a full heat buffer
  can affect whether a reactor is actively consuming at all, but the recipe rate is its continuous
  running rate, as every other machine rate in the planner is.

## Progression ("how far through the game is this?")

`scripts/complexity.ts` scores every resource and recipe 0–1 for how deep into the tech tree you
must be before you can first make one. It reads the dump directly
(`APP=... node scripts/complexity.ts`), prints a landmark table and a histogram, and takes substring
filters or `--tech`. The ingest imports `analyse` and writes the numbers out as `Recipe.complexity`
/ `Resource.complexity`.

The model, and the two non-obvious parts of it:

- **A science pack is worth all the science already spent to unlock it**, with automation science as
  the unit — logistic is 676, chemical 1.3M, space 1.8e13. That is circular (a technology's cost is
  denominated in packs) but the dependency graph _of packs_ is acyclic, so a fixed point falls out
  in five passes. The weights come out exponential, matching how the game feels — 2000 automation
  science is a rounding error next to 400 logistic — and a `log10` at the end turns that back into a
  readable percentage. 100% is the most expensive technology in the tree.
- **A resource costs the max of its recipe's unlock cost and each ingredient's own cost**, minimised
  over the recipes that produce it: a minimax shortest path. The max is the point — a recipe
  unlocked at 10% whose ingredient only exists at 60% is a 60% recipe.

**Four sources of a resource are not recipes**, and without all four large parts of the graph never
become reachable at all:

- `minable` / `loot` on naturally placed prototypes — ores, trees (Angel's gardens are trees), fish,
  biter artifacts. This is the hand-mining route, so it costs nothing.
- **`offshore-pump`, which conjures `fluid_box.filter` out of the tile it stands on.** This is where
  water comes from (the vanilla pump names no filter and means water), and it is the _only_ entry to
  Angel's mud line: `angels-seafloor-pump` is filtered to `angels-water-viscous-mud`, and every mud
  recipe consumes mud. Miss it and mud, clay, clay bricks, and the tier-2 ore buildings are all
  unobtainable. Model it as a conversion from the item that places the pump, so the fluid inherits
  the pump's unlock technology.
- `rocket_launch_products` — the only source of space science in a pre-Space-Age pack.
- `burnt_result` — depleted fuel cells.

Mining, pumping and spent fuel are now built by **`scripts/synthetic.ts`** and shared with the
ingest; see [Synthetic recipes](#synthetic-recipes) for the shape and the rates. Rocket launches
stay inside `complexity.ts`.

Unreachable resources then get a second pass pricing them on their unlock technology alone. That
list is a completeness check, not a feature: a long list means another source like the seafloor pump
is still missing.

## Synthetic recipes

`scripts/synthetic.ts` turns the three machine-shaped non-recipe source families into `Recipe`s and
`Machine`s so the app can show them: pumps (2 recipes in this pack), miners (17 recipes) and reactor
fuel cells (5 recipes), over 25 machines in total. Both `ingest-data.ts` and `complexity.ts` call
it, which is what keeps their ids in step.

The rate conversions are the fiddly part, and all three follow from `Machine.speed` meaning "crafts
per second of a one-second recipe":

- **Pumps.** `pumping_speed` is fluid _per tick_, so the recipe is quoted as "one second, 60 fluid"
  and the speed is `pumping_speed` unchanged. The vanilla pump reads 20× on 60 water, i.e. 1200/s,
  which is what it does.
- **Miners.** `mining_speed` per second against `minable.mining_time` seconds is already the model,
  so both go across as they are. Patch richness is not modelled: a pumpjack's real output scales
  with the well's yield percentage, and these are the 100% numbers.
- **Reactors.** A fuel's `fuel_value` in MJ divided by a reactor's `consumption` in MW is seconds
  per cell, so those become recipe duration and machine speed respectively. Burner effectivity and
  neighbour bonus only change heat output. Only item fuels with `burnt_result` are included.
- **`minable.fluid_amount` is stated ten times too large.** The prototype value must be divisible by
  ten and the game divides it out again, so the `10` on every infinite ore is one acid per ore.

Two exclusions are load-bearing, both about Angel's heavy offshore pump, which is an `offshore-pump`
you place that swaps itself for a `mining-drill` on a hidden `angels-sea-pump-resource`:

- a pump or drill with **no placing item** is half a building, not a production option;
- a resource with **no `autoplace`** is a mod's own scaffolding.

Drop either test and that one pump emits its 1500 water/s twice. The completeness check for all this
is the existing "recipe categories with no machine" line — a synthetic recipe is only emitted when a
machine can run it, so a category turning up there means the two halves have drifted apart.

## Assembler inventory slot order

Factorio can reorder item ingredients between `data.raw` and the runtime recipe. For blueprint
inventory requests, the ingester reads `script-output/ingredient-order.json` when present. Generate
it with the same Factorio version, enabled mods, and startup settings used for the raw dump. Copy
[the ingredient-order scenario](../../scripts/ingest/ingredient-order/) into the Factorio write-data
directory's `scenarios/` folder, then run Factorio with `--test-scenario ingredient-order`. The
scenario writes the file and exits. If you use a different write-data directory for the runtime
export, copy the file next to `data-raw-dump.json` before running the ingester.

The ingester checks that the runtime item list matches the raw recipe's item ingredients and stores
slot order for recipes that differ. Existing datasets without a runtime export use their raw item
order for blueprint requests.

Recipe `main_product` is stored when it identifies a retained result. Producer suggestions use it as
a ranking signal. A recipe with several products can leave this field unset.

## Krastorio 2 (`k2`)

The `k2` dataset was exported from `~/ins/factorio/2.1.24` with Krastorio2 2.1.4. The other enabled
mods were elevated-rails 2.1.24, Krastorio2Assets 2.1.0, Krastorio2MenuSimulations 2.1.0,
bobinserters 3.0.0, ChangeInserterDropLane 1.3.0, EditorExtensions 2.6.1, flib 0.17.2, Honk 5.2.1,
and RampantFixed 2.3.8. Quality, Recycler, and Space Age were disabled. Export the assembler
inventory slot order as described above, and run Factorio separately with `--dump-data`,
`--dump-prototype-locale`, and `--dump-icon-sprites`; combining them only performs the first export.
The matching K2 dump is now archived under `~/ins/factorio/2.1.24/sout-k2/`; the active
`script-output/` contains Nullius. Run
`APP=~/ins/factorio/2.1.24 SCRIPT_OUTPUT=sout-k2 OUTPUT_DIR=src/assets/dataset/k2 node scripts/ingest-data.ts`.
Generate sprites using the raw-types tool above, copy `icons.json`, and encode `icons.png` with
`avifenc -s 0 -q 50 --qalpha 20` as `icons.avif`. The sheet is 1088×1088.

This export has 561 regular plus 10 synthetic recipes, 36 machines, and 487 resources. Known ingest
diagnostics: `kr-vehicle-fuel` has no live item fuel; coke liquefaction omits the catalyst share for
its 25 light oil; 115 recipes/resources have no progression route. These are preserved as exported,
without dataset-specific corrections.

## Nullius progression

The progression analyser gates uranium ore on Uranium guide drone 1, which places the ore patch
through a scripted action. It gives uncharged batteries the progression of their charged items by
modelling vehicle discharge. Neither source adds a factory-planning recipe. Starter repairs with
`nullius-broken-*` IDs are excluded from ingestion and progression, along with their unreferenced
broken items.

## Milestone progression

The normal ingest also emits a versioned `progression.json`. To add or refresh only this asset
against an existing dataset, use the same raw export and set `OUTPUT_DIR` to that dataset:

| Dataset       | APP                      | SCRIPT_OUTPUT |
| ------------- | ------------------------ | ------------- |
| Space Age     | `~/ins/factorio/2.1.19`  | Default       |
| K2            | `~/ins/factorio/2.1.24`  | `sout-k2`     |
| Nullius       | `~/ins/factorio/2.1.24`  | Default       |
| Bob's/Angel's | `~/ins/factorio-2-73-ab` | Default       |

Run `APP=... OUTPUT_DIR=src/assets/dataset/<dataset> node scripts/ingest-progression.ts`, with
`SCRIPT_OUTPUT=sout-k2` for the archived K2 dump. Format after generation. The standalone ingest
checks recipe catalogue coverage and records SHA-256 hashes of the raw dump and the two packed
application assets (JSON parsed and reserialized, independent of whitespace). Each formatted
progression asset must stay below 1 MB.

`src/dataset/progression.ts` is the schema and `Dataset.loadProgression` is the lazy loader. The
data joins to the ordinary dataset by prototype ID. Technologies retain direct prerequisites, all
effects, fixed or formula research costs, triggers, and visibility/availability flags. Ordinary
recipes retain initial availability, every unlocking technology, execution restrictions, and extra
result data needed for batch accounting. Synthetic recipes continue to obtain availability from
their executor and any required acquisition conditions. Labs retain accepted packs, speed, and pack
drain rate. Placement mappings, surface properties, and rocket launch products are included.

Nullius checkpoint rules are extracted from the matching mod archive's
`nullius/scripts/checkpoint.lua` literal table, with the script hash recorded. The requirements use
lifetime force statistics on Nauvis and only become eligible for completion after all prerequisites
are researched. Weighted targets contribute to the same counter. Special scripted conditions are
retained as unsupported requirements; checkpoint marker packs are not ordinary research costs. Hand
gathering, starter repairs and starting kit extraction are outside this ingestion increment.
