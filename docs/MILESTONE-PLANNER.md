# Milestone planner

Proposed UI and implementation plan. Answer “Starting here, what do I need to bring in, what do I
need to build and research, and when will I have 100 construction robots?” Count the cost of
creating the factory that does the work. Stop the clock when the last goal is satisfied.

## How much does the user have to tell us?

With a dataset selected, ask for **a goal, a starting milestone and a supply boundary**. A preset
can fill the last two. Those are enough for a baseline under visible assumptions. To give
“reasonable completion time” a specific meaning, offer one more input, **finish within**. Without it
show a small factory and faster alternatives with their extra costs. A quantity alone cannot
determine how many machines to build.

| Control            | Example                          | Interpretation                                                                                                                                      |
| ------------------ | -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Goal               | Have 100 construction robots     | Final stock. Also support produce, place, complete technology and combinations.                                                                     |
| Starting milestone | Logistic science pack unlocked   | Mark that technology and its prerequisites complete. Preview the set and allow edits. No other branches, labs, packs or ongoing production implied. |
| Outside supply     | Iron and copper plates           | Count every withdrawal. Unlimited and immediate by default. Allow a rate limit per resource.                                                        |
| Finish within      | Optional duration from the start | Compare feasible plans against the same deadline, including factory construction and research.                                                      |

Put **Already here** next to outside supply. Default to empty inventory, no installed buildings and
one character for legal hand crafts. Offer starting kits per dataset. A stack of 50 circuits runs
out, a circuit supplier keeps delivering, and an installed assembler provides machine time. An
assembler in a chest still needs placing. Let users enter completed objective counters and partial
research when resuming. Default unknown progress to zero and show that assumption.

Never infer external supply from a missing recipe. With only plates selected, ask about unresolved
sources together, grouped by the demand that led to them. For example, users can supply crude oil,
water and coal while keeping refining and plastic production inside. Show the consequence of each
choice. Importing petroleum gas removes the need to refine **for that demand**. A required research
trigger may still call for extracting oil. Allow “must make here” to protect these choices.

Assume power, space, transport, storage and placement labour are available, with instantaneous
transfers and placement. Count process fluids and explicit burner fuel. Use normal quality,
unmodified speeds apart from known innate and researched effects, no optional modules or beacons,
and one surface. List exclusions above the result. Unsupported required effects or actions make the
affected estimate incomplete. Don't silently give the player free equipment or research.

## What the user sees

Open **Milestones** alongside the cell planner in the active dataset. Reuse resource search and
icons. Show the goal sentence, starting state and editable supply list above the results. Keep the
existing progress slider independent. Its complexity score cannot identify completed technologies.

1. **Compare** elapsed time, external inputs by resource, new buildings by type and peak active
   counts. Show deltas against the baseline. Select a plan to inspect it, pin a machine count or
   recipe and recalculate. Never add unlike resources into a single price without user weights.
2. **Next actions** lists what can start now. A timeline groups later work by hand, production,
   placement and research. Expand a row for inputs, outputs, executor, start, finish, unlock and
   “needed by”. Show when each machine comes online and which wait delayed the finish.
3. **Accounts** shows opening stock, withdrawals, production, consumption, placements and closing
   stock per resource. Break down demand into goal, research and construction with shared batches
   linked once. Show packs consumed by technology, lab work, other machine work and hand work
   separately from elapsed time. Show reusable buildings and spare batches left at the end.
4. **Unresolved** gives a dependency path and a concrete edit, e.g. “First smelt needs a furnace.
   Supply a furnace, seed the missing bricks or choose another recipe.” Keep partial counts visible
   and withhold a complete ETA until the plan can run.

Save the scenario with its dataset version, explicit starting state, assumptions and overrides.
Regenerate operations deterministically. Keep the generated schedule out of cell URL state.

## Two acceptance scenarios

### Space Age from logistic science to 100 construction robots

Start with the technology above, no labs or machines and external plates. Resolve remaining raw
sources explicitly. Find the robot recipe's unlock and all outstanding prerequisites. Include
research needed by the chosen production routes, even when outside that prerequisite chain.

From the checked-in Space Age recipes, before productivity or spare stock, the last two stages are:

| Stage              | Crafts | Direct inputs                                                                       | Work at speed 1 |
| ------------------ | -----: | ----------------------------------------------------------------------------------- | --------------: |
| Flying robot frame |    100 | 100 electric engine units, 200 batteries, 100 steel plates, 300 electronic circuits |         2,000 s |
| Construction robot |    100 | 100 frames, 200 electronic circuits                                                 |            50 s |

For a **100-second frame production window** with ingredients ready, 20 speed-one machines can make
five frames each. One speed-one final assembler has 50 seconds of work but must wait for frames.
This is a sizing example, not a finish time. Calculate the real window from the schedule. Show
whether building more frame assemblers helps once engines, batteries and research compete for
capacity.

Expand at least 500 circuits from these two rows alone. Each new ordinary lab adds 10 circuits, 10
iron gear wheels and four transport belts before expanding those ingredients. Also expand the
assemblers, refineries, chemical plants, other required equipment and every science pack. Trace
plastic back through oil processing where required and account for lubricant and other fluid
outputs. Schedule the first lab's manufacture and placement before it can consume packs. Allow pack
production and unlocked parts to run during research. Verify the final stock, research history and
actual external withdrawals by replay.

### Nullius production and placement

Use **produce four Small furnace 1 AND place four Small furnace 1** as a test objective. The
checked-in Nullius recipe and placing item share the id `nullius-small-furnace-1`. Four crafts
require 16 stone bricks, eight Nullius iron wire and four Nullius iron plates, with 32 seconds of
work at speed one in a compatible medium-crafting executor. Expand those inputs and the executor
unless already supplied. Check for a legal first source of smelted inputs.

Four craft completions yield four items and four units of production credit. Four placements consume
those same items and create four usable furnaces. Closing stock can be zero. Four imported furnaces
alone satisfy only placement. Four previously installed furnaces satisfy “have four installed” but
do not generate new placement events. If a planned smelting operation already needs these furnaces,
reuse them. Do not order another four.

The matching Nullius 2.1.3 script defines the furnace checkpoint as a net build count of four small
furnaces, eligible after nullius-metallurgy-1. The combined objective above is a separate planner
test. Verify eligible game events against a recorded game fixture before shipping a preset. Model
cumulative production, placement events and current installed count separately. Support counters
that start only after a prerequisite. Preserve finite starter items when supplied in the scenario.
Treat hand gathering and one-off repairs as negligible setup work for the initial planner.

## Data needed before the UI can promise a result

- Use `src/types.ts` and the active dataset for resource identity, recipes, durations, compatible
  machines, speed and placing items. Extend ingestion following [INGEST](guides/INGEST.md). Load the
  version-matched `progression.json` on demand using `Dataset.loadProgression`. Include initial
  recipe availability, technology prerequisites, alternative unlocks, effects, research unit counts,
  pack amounts, time per unit, trigger definitions, lab inputs, speed and placement mappings.
- Inspect [the K2 extraction](../scripts/milestones/extract.ts) and
  [milestone model](../scripts/milestones/model.ts) for reusable prerequisite and costing logic.
  Keep [the existing reports](milestones/README.md) reproducible. Their fractional work totals and
  exclusions cannot supply a construction schedule. Neither `sciencePacks` nor
  `scripts/complexity.ts` is a substitute for the unlock graph.
- Use the embedded progression rules for scripted goals and add further dataset-specific starting
  kits and acquisition actions as needed. Record whether hand crafts, imports or prior events count
  for each rule. Treat unknown triggers as explicit blockers with an option to record actual
  completion. Validate references and fixture provenance at ingestion.

## From goals to operations

Build a pure planner under `src/compute/milestone/`. Keep Preact controls under
`src/components/milestone/`. Use the existing cell solvers for rate estimates where useful. A
balanced steady flow cannot prove that the first batch can start.

1. **Normalize goals.** Separate final inventory constraints from event counters and technology
   completion. Track stock, installed capacity, completed unlocks and counters independently.
   Reserve final stock against later consumption. Match compatible goal events to existing work
   before adding demand.
2. **Choose routes and close dependencies.** Honour pins, prefer already feasible routes, then try
   reachable alternatives in stable order. For each recipe include its unlock, ingredients and legal
   executor. For each new executor add its placing item as ordinary production demand. For each
   technology visit outstanding prerequisites once, then require either its trigger actions or
   compatible labs and packs. Repeat for packs, labs and newly introduced buildings until no
   requirements change. Backtrack on impossible routes. Report unresolved choices when the search
   budget runs out.
3. **Plan whole batches.** Pool demand across consumers, deduct unreserved stock and credit
   co-products once. Round up crafts and retain leftovers. Keep fluid temperatures, fuel and
   catalyst returns distinct. A cycle needs a runnable first operation with real seed stock. Check
   first-machine construction the same way. A machine cannot make itself before placement. Flag
   probabilistic yields as estimates and avoid claiming guaranteed completion from averages.
4. **Schedule and replay.** Emit supply, acquire, craft, place, research and objective events. Each
   records dependencies, reason, executor, quantities, start and finish. Reserve inputs and capacity
   at start, credit outputs and unlocks at finish. Split batches to feed downstream work early.
   Share one character queue and reuse idle compatible buildings. Advance to the next completion or
   supply arrival, prioritising work on the longest remaining dependency path. Report a stalled
   frontier if nothing can advance.
5. **Run research.** For a fixed technology with N remaining units, each pack demand is N times its
   per-unit amount and base work is N times seconds per unit. Run one active technology, combining
   compatible labs as they become ready and packs become available. Track partial progress and pack
   consumption across lab additions. Apply effects only after completion. Trigger actions take their
   own scheduled time and incur no invented pack charge.
6. **Compare capacity choices.** Start with the smallest runnable set, reusing machines where
   possible. Try adding labs or machines on the limiting path, including larger jumps for long
   stages. For every trial rebuild dependencies and replay from the same opening state, charging for
   all additional infrastructure. Stop at user caps or a bounded search budget. Discard plans
   dominated on time and all external costs. For a deadline highlight a meeting plan with fewest new
   buildings, breaking ties by elapsed time. If none meet it, show the fastest found and the
   constraint. Label results as candidates without claiming optimality or impossibility.

## Delivery and checks

1. **Data and fixtures.** Progression and lab data are extracted for all four datasets. Nullius
   checkpoint definitions are included, with unsupported special conditions identified. Verify
   starter state separately. Test shared prerequisites, alternative unlocks, trigger-only research
   and missing references in `test/scripts/`.
2. **Fixed capacity first.** Implement the event ledger and independent replay checks. Test finite
   stock versus rate-limited supply, pooled batch rounding, first-lab bootstrap, pack starvation,
   seeded cycles, machine reuse and the four-furnace counters. Reject negative stock, double
   booking, early unlocks and unmet goals.
3. **End-to-end UI.** Ship the scenario editor, blockers, accounts and timeline together. Test both
   scenarios with pinned fixture data and accessible Preact interactions. Verify that adding an
   existing lab removes its build cost and that removing an oil source exposes the affected chain.
4. **Capacity comparison.** Add deadline search and cancellation. Test a frame bottleneck, a supply
   bottleneck where extra machines do nothing, and an expensive expansion that delays completion.
   Require replay to reproduce every displayed total and finish time.

Defer blueprint layout, belt routing, power-grid construction, save import and global optimisation.
The first useful result is an auditable sequence of operations under stated assumptions.
