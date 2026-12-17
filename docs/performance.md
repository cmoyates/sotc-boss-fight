# Performance experiments

[Project](../README.md) · [Rendering](rendering.md) · [Milestones](mvp-brief.md)

The proposed stretch target is sustained 120 FPS at native 2560 × 1440 on an M3 Max with 36 GB unified memory. That leaves 8.33 ms per frame. This is a hypothesis. No game benchmarks exist yet.

## Capture a comparable run

1. Record the build revision, optimization profile, machine, OS, graphics backend, power mode, display cap, internal and output resolutions and quality settings.
2. Use a fixed simulation step, seeded effects and a recorded input stream. Save checkpoints at the plant, elbow transfer, shake and landing. Record the camera path separately for graphics-only comparisons.
3. Measure a cold run for first-use stalls. Warm up pipelines and repeat the identical sequence at least three times for steady performance. Include one sustained run to check thermal behaviour.
4. Report frame-time median, p95, p99, worst hitch, CPU simulation and render submission times, GPU pass times where available, and peak memory. CPU and GPU work can overlap. Do not add their totals to estimate presentation time.
5. Compare screenshots and moving footage at matching ticks. Inspect disappearing grips, temporal trails, flicker, contact drift and newly revealed surfaces. Report upscaling or generated frames separately.

## Example experiment

Compare ordinary LOD and meshlets on identical shoulder plates. Fix camera, lighting, material quality and resolution. Record triangle counts, culling time, total GPU time and memory during the approach and the close-up. If fewer triangles cost more time, investigate the extra passes and memory traffic before expanding the experiment.

## CPU work

Profile optimized builds with representative input. Separate anchor queries, pose solving, collision and rendering preparation. Try contiguous batches and allocation reuse where a measured hotspot warrants it. Test layout changes on Apple silicon before adopting processor-specific advice. Keep expensive release experiments out of the normal edit-run loop.

## Result template

| Field | Record |
| --- | --- |
| Hypothesis | Expected improvement and likely trade-off |
| Setup | Revision, hardware, build, replay and settings |
| A / B | One controlled change and repeated timing distributions |
| Quality | Matching frames, motion review and gameplay checks |
| Decision | Keep, revise or drop, with the measured reason |
