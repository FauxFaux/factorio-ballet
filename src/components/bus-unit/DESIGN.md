# Bus unit

A bus unit takes its inputs at the west edge, processes them in blocks of machines along an
eastbound bus, and returns the cell's outputs to the west. Most belts run east. A layout plan
describes how machines tap into the bus, put their products onto it, terminate or reuse tracks, and
connect to westbound output belts. We want to exploit a cell's machine ratios to find a small set of
promising west-to-east machine orders, then try layout plans against them. We can extend the
available plans as we encounter new arrangements of machines, belts and inserters.

## Worked example

[`cell.json`](../../../cell.json) is a solved Space Age cell with five copper-cable machines (`W`),
two electronic-circuit machines (`G`), and twelve advanced-circuit machines (`A`). The recipes come
from the [Space Age recipe dataset](../../assets/dataset/space-age/recipes.json). Machine and belt
properties come from [the corresponding static dataset](../../assets/dataset/space-age/static.json).
The exported rates imply a crafting speed of 0.75 (assembling machine 2), with no productivity
bonus.

| Machine | Recipe per craft                                                             | Craft time | Count | Input /s per machine                  | Output /s per machine |
| ------- | ---------------------------------------------------------------------------- | ---------: | ----: | ------------------------------------- | --------------------- |
| W       | 1 copper plate → 2 copper cable                                              |      0.5 s |     5 | 1.5 plate                             | 3 cable               |
| G       | 1 iron plate + 3 copper cable → 1 electronic circuit                         |      0.5 s |     2 | 1.5 iron + 4.5 cable                  | 1.5 green circuits    |
| A       | 2 electronic circuits + 2 plastic bars + 4 copper cable → 1 advanced circuit |        6 s |    12 | 0.25 green + 0.25 plastic + 0.5 cable | 0.125 red circuits    |

The west interface supplies 7.5 copper plates/s, 3 iron plates/s and 3 plastic bars/s, and receives
1.5 advanced circuits/s. The five cable machines produce 15 cable/s, of which 9 goes into electronic
circuits and 6 into advanced circuits. The two electronic-circuit machines produce 3 circuits/s, all
consumed by the advanced-circuit machines.

For the examples below, choose a basic `transport-belt` with capacity 15 items/s across both lanes.
The same dataset defines fast, express and turbo belts at 30, 45 and 60 items/s respectively.

### Grouped production at the baseline speed

```text
west → W W W W W | G G | A A A A A A A A A A A A → east
```

The copper-plate track can end after the last `W`. A cable belt carries 15/s at that point, falling
to 6/s after the last `G`. The iron-plate track ends at the last `G`, and the new electronic-circuit
track carries 3/s into the `A` group. Plastic is brought from the west to the `A` machines. The
westbound advanced-circuit belt collects the output along the final group and returns it to the
interface. Tracks belonging to different materials may reuse the same physical space at successive
positions if the layout plan supports the transition.

### Double the speed, keep the machine counts

Doubling every machine's effective speed preserves the 5:2:12 ratio and doubles the throughput. The
grouped order now requires a 30 cable/s crossing between `W` and `G`, or two basic belts. It is
possible to keep the cable on a single belt by bringing production and consumption together.

```text
west → W W G W G W W | A A A A A A A A A A A A → east
```

Each `W` adds 6 cable/s, each `G` takes 9/s, and each `A` takes 1/s. The eastbound cable rates after
the first seven machines are 6, 12, 3, 9, 0, 6 and 12/s. The advanced-circuit group consumes the
remaining 12/s. Electronic circuits peak at 6/s, so the whole `G` group can still precede the `A`
group. The trade-off is that the copper-plate track has to extend further east and the layout needs
more changes of machine type.

### Interleave the final consumer as well

At six times baseline speed, the two `G` machines together produce 18 electronic circuits/s. If we
want to use a single basic belt for electronic circuits, we can consume one `G` machine's 9
circuits/s in six `A` machines before producing the second batch.

```text
west → W W G W A A A A A A | W G W A A A A A A → east
```

The electronic-circuit flow peaks at 9/s. Cable now peaks at 36/s (three basic belts in this
whole-machine ordering), compared with 90/s (six belts) for grouped production. At this speed a
single `W` produces 18 cable/s and a single `G` consumes 27/s, so multiple cable tracks or a layout
plan supporting local transfer are needed. In each case these calculations describe throughputs.
Actual belt access, lane assignment and inserter feasibility still need to be established.

## Inputs to the search

Use the solved cell's entry identities, machine counts and per-machine material rates from
[`Solution`](../../solve/index.ts). The gross `inputRates` and `outputRates` retain the local
insertion workload, while `rates` supplies the net change in throughflow. These already account for
machine selection, speed, productivity and fuel. Use the selected belt's actual capacity. An entry
represents a machine configuration, so two entries for the same recipe with different loadouts may
have different rates and should remain distinct.

The JSON export is an example of the input data, generated by
[`cellSolutionJson`](../cell/as-json.tsx). Its `rate` values are totals for a recipe row; divide by
its solved count to obtain per-machine rates. Its `ratio` is the total count of connected machines
per machine of the row, from [`recipeConnections`](../cell/connection-calc.ts). For example, the
cable input of `G` has ratio 5/2 because all five `W` machines are connected through cable. Only
three of those five machines' worth of cable is consumed by the two `G` machines. For a particular
material, the useful production ratio is the consumer's demand per machine divided by the producer's
supply per machine. This gives 3:2 for `W:G` on cable, 1:6 for `G:A` on electronic circuits and 1:6
for `W:A` on cable. For resources with several producers or consumers, use the material balance
across all of them. The exported `layoutOptions` describe existing kernel sizes and column
capacities. Bus-unit plans will have their own geometry and insertion constraints.

Initially assume a complete solution with positive counts, an acyclic item dependency graph, and
only forward belt transport for internal items. Round each solved count up (allowing for
floating-point noise) and distribute each row's actual input and output rates evenly across its
physical machines. This gives each machine in a row utilization equal to the solved count divided by
the rounded count and preserves the original cell throughput. Cyclic item dependencies, returned
items and internal westbound belts need extensions to the flow model.

## Searching machine orders

### Search prefixes by machine counts

Identical machines within an entry are interchangeable. A prefix of the order can be represented by
a vector `p` giving how many machines of each entry have been placed. For example, `(2, 1, 0)` means
two cable machines and one electronic-circuit machine have been placed. There are 1,058,148 distinct
complete permutations of the example's nineteen machines, but only
`(5 + 1) × (2 + 1) × (12 + 1) = 234` count vectors. The placed count grows by one at each step,
forming a directed acyclic graph of search states.

For belt-only orders, at each boundary between machines conservation determines the required
eastbound throughput of an internal material or an external input, independent of how the prefix was
reached.

```text
F(material, p) = external input rate(material)
                 + sum(p[i] × net rate(i, material))
```

External outputs have a separate westbound return flow. For a pure terminal product the flow at a
cut is the sum of production by machines still to the east, decreasing to zero at the far end. For
an initial implementation, restrict exports to terminal products. Surplus intermediates would
require a decision about where to remove their westbound share.

In the belt-only search an entry can be the next machine if it has remaining count and all its input
rates are available from the current eastbound flow. For the first acyclic scope, this is equivalent
to keeping the new internal and input balances nonnegative. For each material compute the cut's
required full belt count as `ceil(F / beltCapacity)`, ignoring floating-point noise. Sum across
materials for a model with dedicated belts, and include the separate return flow. This is a
throughput estimate under the dedicated-belt assumption. Mixed half-belts, local direct insertion,
turnarounds and inserter access can change the physical width. A cut between machines can reuse a
track only if the plan permits it.

### Produce a small set of candidates

1. Start with grouped topological orders. Keep all the machines for an entry together, placing each
   entry after its producers. For branches, prefer orders which finish a material's last use early.
   These candidates can retire entire input tracks and have few layout transitions.
2. Search the count-vector graph with machine-by-machine transitions. Prioritize moves which consume
   accumulating intermediates, produce just enough to enable a downstream machine, or finish using a
   supplied material. In effect the production ratios determine the natural batch sizes, such as two
   `W` to enable the first `G` in the example. No explicit enumeration of all shuffles is required.
3. Try different transport objectives or budgets. For a plan with a fixed cable capacity, reject
   states exceeding that capacity. Otherwise minimize peak simultaneous belt demand, then total belt
   crossings (the sum of demand at each cut, a proxy for belt length). Also try minimizing peak
   demand for individual high-volume intermediates and penalizing machine-type changes. Keep several
   distinct high-ranking paths per state, including the last machine type when scoring changes.
   Different objectives may favor grouped production, partial interleaving, or fine-grained ratio
   groups.

The small example is suitable for exact dynamic programming, reconstructing the best order for an
additive cut cost or a fixed peak-width budget from predecessor pointers. To optimize peak and then
cumulative cost, first determine a minimum feasible peak and then minimize cumulative cost under
that peak, or retain nondominated cost pairs. The product of the entry counts plus one can still
grow quickly for larger cells. Use a bounded beam search, retaining a configurable number of
promising prefixes at each placed-machine depth, when enumerating the graph is too expensive.
Deduplicate equivalent candidates and use stable ordering for reproducible results.

Ratios also suggest useful repeated blocks when the whole count vector has a common divisor. For
example, a 10:4:24 cell can be searched as two 5:2:12 blocks as an additional candidate. The
external input and output tracks still carry the full cell's remaining or accumulated rates, so
repetition needs to be evaluated in the context of the whole bus. The individual dependency ratios
may suggest smaller local blocks even when the full count vector has no common divisor.

### Try the layout plans

Pass the ordered entries and the material rates at every cut to the layout engine. A plan can
allocate continuous lanes, reuse tracks whose materials are finished, and choose inserters and
machine orientations. It may also consume a consecutive group of machines as one locally routed
pattern, allowing direct insertion between ratio-matched machines. Check gross ingredient and
product rates against the plan's actual inserter and belt-lane capacities, as well as geometry and
transport connectivity. A prefix's rate vector alone cannot describe its physical track order or
access, so retaining more than one order for the same count vector matters when trying plans.
Pruning on a transport budget is sound only for plans that enforce that budget and the assumed
routing model. A failed candidate should lead to the next order or plan; exhausting a bounded search
does not prove that the cell has no valid layout.

For a first implementation, generate the grouped order, the lowest-cost orders under a few
throughput budgets and the best orders with a machine-change penalty. Compare them using the example
at baseline, double and sixfold speed. This exercises the transition from grouping to interleaving
without requiring a general-purpose geometric router.

## Direct insertion and two-row blocks

A machine order describes placement along the bus. Producers may sit immediately east of their
consumers. Identify machines by their index in the order so that equal recipes and repeated blocks
can have different connections. Match on utilization-adjusted rates and resource ids.

An adjacent pair can pass a shared product **in either direction** across a one-tile gap. Try the
bus and direct insertion for each eligible product. Up to three transfers share the gap. Removing
the last one closes it and allows rearrangement between machines again.

- In `[C] → [E] ← [C]`, two copper-cable assemblers at 75% utilization each insert 2.25 cable/s
  directly into the central electronic-circuit assembler. It gets all 4.5 cable/s without a cable
  belt. Removing the westward link would leave a 2.25/s shortfall at the middle machine.
- In `[E] ← [C] → [E]`, a producer can split output between both neighbors. Process gaps from west
  to east. Each enabled transfer takes the smaller of remaining production and remaining demand. If
  a trial disables an earlier link, recalculate the available rate for the later one. This greedy
  split does not search all continuous rate allocations.
- Three copies of `[I] → [T]` or `[T] ← [I]` transfer 2 gears/s per pair at 1×. The west edge
  supplies 18 iron plates/s and receives 12 belts/s in either case.

After allocating direct transfers, check each residual input against the external supply plus net
residual production to its west. Reject a layout as soon as a material falls short. This check
applies to every subset of transfers, including the belt-only case. Only direct inserters can carry
intermediates west.

For three producers followed by two consumers with matching total rates, place this nine-tile block
(each letter spans one tile of a 3×3 assembler face).

```text
iron plate →       electronic circuit ←
 GGG GGG
 ↑ ↑ ↑ ↑
WWWWWWWWW
copper plate →
```

The lower machines start at x = 0, 3, 6. The upper machines start at 1, 5, four tiles north. The
outer producers each feed their nearest consumer. The middle one splits equally across the two
overlapping faces at x = 3 and 5. At 3 cable/s per producer the four transfers carry 3, 1.5, 1.5 and
3 cable/s. Blocks can repeat or share a bus with ordinary machines. For example, in the worked cell,
place two other cable machines before the block and carry their 6 cable/s through to the
advanced-circuit machines.

Subtract each direct rate from both endpoints **before** allocating lanes. Scale transfers and
residual taps together at each speed. A cut inside a block now counts only belt traffic. The full
material balance at its boundary is unchanged. Only the outer face of each stacked row can tap
belts. Reserve each residual material on that side throughout the bus and skip conflicting stacks.
This conservative rule lets the two rows be processed in production order and drawn independently
west to east. Count peak lanes where the two banks overlap in space. For example, the first
electronic-circuit belt can start before the last copper-plate lane ends. Keep lane positions fixed
inside a block and across a direct gap. A rearrangement there would separate the machines.

Compare the belt lengths along the actual machine spans. An adjacent handoff adds one tile to the
three-tile machine pitch. A stack spans three machine widths and shares its one-tile vertical gap
across four transfers. Allow space for the upper bank to change height at a stack boundary. Keep the
existing penalties for lane moves and crossings. These are conceptual estimates for 3×3 machines.
The arrows specify required rates, without simulating inserter speeds or stacks.

## Lane sketch implementation

The bus unit now samples up to 384 distinct valid orders with a seeded search. It varies the
preference for continuing the same recipe and consuming intermediates, tries grouped orders, and
also tries repeating smaller whole-machine ratios. Try up to 128 additional physical orders by
swapping a neighboring producer and consumer, swapping disjoint pairs together, or reversing an
order to test a westward chain. Evaluate a belt-only candidate wherever feasible. For each direct
layout type, shortlist up to 32 orders by potential direct rate and evaluate them at all speeds with
every eligible transfer enabled. The stacked variant takes matching groups of five. Its four
internal transfers stay together. Horizontal transfers elsewhere remain optional.

For each type, refine the leading orders by overall score, baseline cost and higher-speed cost.
Include the best baseline candidate whose order also works without direct insertion. With up to six
horizontal transfers, compare every subset. For longer orders, try removing links from west to east,
retaining each change that improves the objective. Group consecutive links when needed to bound the
work to 64 extra placements per refined order. This bounded search can miss combinations. For each
trial rebuild the geometry and allocate the residual lanes from scratch. At each group entrance,
prioritize lanes needed by later machines in the group as well as current taps. This avoids putting
a return belt out of reach just before its first drop.

A reachable belt can make an adjacent transfer redundant. For example, if a producer already has to
put excess cable onto a lane passing the consumer, handing a small amount directly to the consumer
can replace one input tap with one direct inserter and add a tile of length. The same transfer may
still be worthwhile at higher speeds if it avoids another lane or a crossing.

The UI shows up to four distinct layouts based on overall score, baseline cost, higher-speed cost
and grouping or repetition. For each objective, compare routes within each order before filtering
for variety. Prefer fewer transfers on ties. No layout type is guaranteed a card. Repeated blocks
must repeat the transfer pattern as well as the machine order. Fractional counts are rounded up, and
the UI reports the average utilization of each affected row. All lane flows use the
utilization-adjusted rates, scaled by the chosen speed multiplier. The sketch is bounded to 120
physical machines and 48 active lanes per direction at a machine.

Each material is allocated dedicated half-belts, filled in ordinal order at each machine. The
difference in rate across a machine is the tap on that lane. Both sides of the machine can carry
eastbound ingredients and intermediates as well as westbound terminal products. Both lanes of a
physical belt must run in the same direction. At each machine, a physical belt may have input taps
or output taps, but cannot have both. The nearest two belts (four lane positions) on each side are
accessible, giving eight possible input positions, with at most four output taps in total. New lanes
may be assigned to either side; continuing lanes retain their side. The sketch compares holding
existing lanes in place against rearranging them within their respective sides before a machine to
prioritize access. Moving continuing tracks reserves three tiles, and a reversal of their relative
order on the same side estimates a crossing requiring extra routing. It also penalizes long taps and
near-lane drops. Once the lane tracks are placed, singly occupied belt runs with an output tap use
the far lane throughout. On shared belts the two lanes may be exchanged over a continuous run when
that removes more near drops and adds no crossings. The final score and diagram use these adjusted
lane positions.

The heuristic score at each speed combines three times the peak number of material lanes with
average per-machine complexity. Lane placement charges 1.6 per belt position. Final ranking weights
that charge by the length in machine widths along each bank. Starting an eastbound material lane
also costs 0.8 (half the charge for a machine width of belt). This accounts for the setup of a
material's belt run, including where it occupies a previously retired material's slot. Continuing
the same material lane through multiple machines incurs this charge only once. For example, a
Nullius iron sheet assembler feeding an adjacent belt assembler can avoid starting a sheet lane even
when the preceding motor assembler frees a plastic lane for reuse. Each belt tap or direct transfer
costs 0.2, so replacing two belt taps with one direct transfer saves one inserter. Additional
charges are 0.4 per long tap, 0.7 per near drop, 4 per rearrangement station, 2 per moved lane and
12 per crossing. These are relative complexity weights. The depicted rearrangement space uses the
precomputed routing widths below. Carrying an extra belt and using a long inserter is therefore much
cheaper than crossing another track. Access-budget violations cost 100 each and take priority when
choosing a local lane placement. The overall order score combines the baseline and mean cost at 1×,
1.5×, 2×, 3× and 6×, with a preference for fewer machine runs and repeated whole-cell blocks. The
diagram lets the user inspect the lane layout at each multiplier with fresh lane allocations for the
same placement. The model estimates transport and access complexity. Physical inserter throughput
and exact belt geometry remain outside the sketch.

## Solving a lane rearrangement

The [belt lane debugger](../lane-routing-debug.tsx) can solve one rearrangement in isolation. The
bus search and `bus-unit-plan` export use the
[precomputed width table](../../assets/lane-routing-widths.json) to reserve space at a cut. It
covers one to five distinct continuing lanes, each on one of three belt rows (rows 2–4, counted from
one). Row 1 is available for routing, and underground reach is four hidden tiles. Labels are
assigned in source-slot order, so arbitrary lane identities share the same lookup. There are 36,
450, 2,400, 5,400 and 4,320 input/output combinations for each lane count, respectively, including
unchanged interfaces (zero additional columns).

The [generator](../../../scripts/experiment-lane-routing.ts) first solves elementary lane exchanges
and whole-belt exchanges, then composes validated routes across straight interface columns. Shortest
paths supply feasible upper bounds for all permutations. Optional direct refinement tries smaller
widths for the composed routes. The table therefore gives space estimates, with some widths larger
than the true minimum. The cache stores directly solved widths; zero in that cache means no solution
was found within the allotted budget. Rebuild from the saved direct widths with
`node scripts/experiment-lane-routing.ts`. The bus sketch keeps the four-row lookup. The
experimental [height-five](../../assets/lane-routing-widths-h5.json) and
[height-six](../../assets/lane-routing-widths-h6.json) lookups keep the same interface rows and add
one and two outer routing rows respectively. Their generator inherits the preceding height's
validated upper bounds. At height five the interfaces are centered, so reflecting a route also gives
an upper bound for its mirrored lane permutation. Each remaining bound above one column is probed
with bounded fixed-width solves, followed by a longer refinement pass on selected small
permutations. A timeout preserves the best known feasible bound. A zero in the taller direct caches
records an attempted case without a new narrower solution.

The following are median and maximum column bounds for cuts that actually move lanes.

| Continuing lanes | Moving combinations | Height 4 median / max | Height 5 median / max | Height 6 median / max |
| ---------------- | ------------------- | --------------------- | --------------------- | --------------------- |
| 1                | 30                  | 1 / 2                 | 1 / 2                 | 1 / 2                 |
| 2                | 435                 | 2 / 5                 | 2 / 4                 | 2 / 4                 |
| 3                | 2,380               | 4 / 7                 | 3 / 6                 | 3 / 6                 |
| 4                | 5,385               | 6 / 12                | 5 / 9                 | 5 / 9                 |
| 5                | 4,314               | 9 / 16                | 7 / 11                | 7 / 11                |

Height five improves 7,844 of the 12,606 bounds from height four. Height six improves another 2,577
bounds compared with height five. Including unchanged interfaces, the counts fitting within three
columns are 2,417, 3,738 and 3,972 respectively. Rebuild the taller lookups in order with
`LANE_ROUTING_HEIGHT=5 node scripts/experiment-lane-routing.ts` and
`LANE_ROUTING_HEIGHT=6 node scripts/experiment-lane-routing.ts`.

For each bank, use all continuing lane slots before and after the cut, including stationary lanes.
Read a westbound bank from east to west. Both banks share the same gap, so use their maximum width.
The machine positions, shaded gap and belt-span score use that width. A solved gap links to the
width-determining bank’s normalized interfaces in the debugger, opening a separate tab. Mixed
direction banks and rearrangements outside the lookup's lane or row bounds use the original
three-column sketch estimate. Each distinct lane identity is modeled as a distinct material;
same-material filter behavior and exact placement of the transition remain unverified.

Place eastbound sources at `x = -1` and sinks at `x = width`, and westbound sources at `x = width`
and sinks at `x = -1`. These columns sit outside the routing area. Both directions can share the
same routing area. **Solve** uses only the sources and sinks as constraints and replaces the routing
on success. In-grid interfaces keep their positions and directions. Each occupied lane carries one
full lane of one item. Source and sink counts must match for each item, including duplicates, and
empty sink lanes must stay empty. A bus cut with two partial streams that could share a lane can
therefore require more space in this model. Machine taps, inserter access and flow rates belong to
the surrounding bus plan.

### Placement and flow

[`buildLaneModel`](../../compute/routing/lane-routing-model.ts) builds a CP-SAT model for one width.
A tile can be empty or covered by one placement in any of four directions. Each lane has an input
and an output port. Active connections preserve the item and each internal port has either one
incoming and one outgoing connection or neither. This prevents duplication and merging, even for
identical items. Disconnected cycles can exist in the model but cannot supply a sink or absorb a
source.

- A single side feed with no belt feeding from behind makes a corner and preserves both lanes. A
  feed from behind or the opposite side makes it a sideload onto the near lane. Even an empty belt
  pointing into the junction can change which rule applies.
- Underground entrances and exits must pair. Reach counts hidden tiles. The model considers aligned
  pairs shortest first, as in [`buildBeltGraph`](../../bp/belt.ts). Surface belts can cross a
  tunnel. Only the incoming lane facing the exposed half can sideload onto an endpoint.
- A filtered splitter occupies two adjacent tiles. Both inputs can feed it at once. The filter
  selects an output belt by item and preserves left or right lane relative to travel. For example,
  feeding `AB` and `_D` and filtering out `B` can produce `AD` and `_B` in a single step.

The solver checks the emitted footprints and runs
[`analyzeLaneRouting`](../../compute/routing/lane-routing.ts) on the resulting entities. It rejects
shared lanes, stranded or looping source paths and incorrect sink contents. This checks the
debugger's connectivity rules, without simulating item timing or backpressure.

### Width, cost and limits

[`solveLaneRouting`](../../compute/routing/lane-routing-solver.ts) holds height and underground
reach fixed. It tries widths in increasing order up to the grid width, moving the east boundary
sources and sinks with it. The debugger also offers a fixed-width solve. Within a width the
provisional cost is 1 per belt tile, 5 per underground pair and 8 per splitter, plus 1 per used bend
and 1 per sideload. A bend carrying two lanes costs the same as one carrying a single lane.

The [regression cases](../../../test/compute/routing/lane-routing-solver.test.ts) use height 5 and
reach 4. Each pair gives the left and right lanes of an eastbound belt, with `_` for an empty lane.
Rows count from zero at the top. Costs are minima at the narrowest feasible width.

| Sources by row         | Sinks by row           | Width | Cost |
| ---------------------- | ---------------------- | ----: | ---: |
| 0 `AB`, 4 `CD`         | 2 `BA`, 4 `CD`         |     2 |   20 |
| 0 `AB`, 4 `CD`         | 2 `BC`, 3 `AD`         |     4 |   35 |
| 0 `AB`, 2 `CD`, 4 `EF` | 0 `AD`, 2 `BE`, 4 `CF` |     4 |   42 |
| 0 `AB`, 2 `C_`, 4 `_D` | 0 `BC`, 2 `AD`, 4 `__` |     4 |   37 |

The default budget is five seconds **per width**. A timeout without a solution advances the search
and leaves that width unresolved. A wider solution can then be feasible with an unknown minimum
width. Conversely, a solution at the first width after all smaller widths were ruled out proves
minimum width even if the cost is still open.

Search time depends on the permutation. With the same height and reach, CP-SAT ruled out widths 1
through 6 for `AB CD EF` to `FA BC DE` on rows 0, 2 and 4. A 30-second run at width 7 left
feasibility unknown.

## Fluid connections

Fluid ingredients and products retain their solved rates for the legend and export. They do not
require lanes, affect the order search's forward-flow constraint, or participate in direct
insertion. The sketch reserves one pipe connection per fluid ingredient or product, using the
selected machine's prototype fluid boxes and the recipe's fluid-box assignments. It rotates the
machine to expose those ports on its north or south faces. The search coordinates rotations across
recipe rows to keep each fluid on one bank. It retains up to four promising rotation combinations
for each side preference plus the independent per-row preferred rotations. Each fluid that appears
on both banks adds 12 to the layout cost, regardless of the number of taps or speed. This allows
split connections when they improve item access or avoid more expensive geometry. All copies of an
entry use the same orientation across the layout and speed multipliers. For example, an electric
engine assembler reserves the middle tile on the lubricant input face. A recipe using fluid input
and output ports on opposite faces reserves both.

Fluid machines use the existing three-tile machine footprint. Each allocated fluid connection
occupies one face tile, leaving the other tiles for item inserters. Item taps on a fluid machine are
assigned distinct available tiles. Excess taps count towards the access-budget warning. A stacked
machine can use fluid ports on its outer face. The fluid arrow ends at the port; pipe routing and
pipe throughput are outside the sketch. Fluid connections count as one insertion each in the
complexity score, regardless of speed. Machines requiring a different footprint or connections that
cannot all face north or south are unsupported by this initial fluid layout.

## Sharing a plan

Version 2 of `bus-unit-plan` records the placement kind and the selected speed's geometry. Each step
in placement order has a top-left tile coordinate (`x` east, `y` south) relative to the first lower
machine. A stacked step's `side` names the bank it can reach. Each direct transfer identifies its
`from` and `to` step indices, material, rate at that speed and tile offset along the source face,
zero-based from the west or north. A westward transfer has a larger `from` index than `to`.
Per-recipe base rates remain gross so the original problem can be reconstructed. The `laneStarts`
estimate counts eastbound material lanes that start at a machine, including those that reuse a slot.

Fluid-using steps include the machine `direction` and `fluidTaps`, with the material, flow, face,
zero-based tile offset, fluid-box index and rate at the selected speed. Their item lane taps include
an `offset` when a face tile has been allocated. The `splitFluids` estimate counts distinct fluids
with connections on both banks.
