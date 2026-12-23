- plan support for datasets: docs/DATASET.md
- work out why INGEST.md wants to update INGEST.md instead of do it
- extend assembler designer to return error messages in all cases
- rename assembler-designer and design-assemblers to have very different names (radar hack
  assemblers?)
- Preserve orientation-specific fluid port positions through ingest, packing, and layout. Both
  Nullius wells export four offsets in `PipeConnectionDefinition.positions`. The draft dataset
  keeps the north offset, and rotating it places the port on the wrong tile for east and west.
  Use the offset for the machine's facing when the tuple is present.
- Determine how Factorio applies productivity to returned inputs in eight Nullius recipes
  (bacteria, worm, fish, and arthropod tiers 2 and 3). They enable productivity and omit
  `ignored_by_productivity` for the returned input. The planner pays the bonus on the full
  output. Design an in-game experiment to measure bonus output before changing the ingest
  or rate calculation.
