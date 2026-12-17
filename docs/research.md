# Research notes

[Project](../README.md) · [Animation](animation.md) · [Rendering](rendering.md)

These are starting points for experiments. Published demo timings describe the authors’ workloads. The project has no local benchmark results yet.

## Motion and assets

- [David Rosen’s GDC talk](https://www.youtube.com/watch?v=LNidsMesxSE) and [Wolfire’s engine source](https://github.com/WolfireGames/overgrowth) — study how sparse poses support responsive movement. Try one hang-to-brace transition before building an animation library.
- [Atomic’s rigged-character workflow](https://x.com/Atomic0111/status/2129978442531876907) and [Mixamo’s rigging constraints](https://helpx.adobe.com/creative-cloud/faq/mixamo-faq.html) — evaluate generated humanoid topology with a gripping pose. Budget a separate rig for the giant.

## Geometry and GPU architecture

- [Apple’s mesh shading talk](https://developer.apple.com/videos/play/wwdc2022/10162/) and [meshoptimizer](https://meshoptimizer.org/) — understand cluster bounds and cone rejection. Test a rigid plate at grazing angles.
- [Native wgpu](https://github.com/gfx-rs/wgpu) and [Bevy’s experimental meshlet renderer](https://docs.rs/bevy/latest/bevy/pbr/experimental/meshlet/struct.MeshletPlugin.html) — verify actual adapter capabilities, renderer constraints and baseline cost.
- [WebGPU virtual mesh](https://github.com/ericflo/webgpu-virtual-mesh) and [live demo](https://webgpu-virtual-mesh.neuralcolumn.com/) — inspect cluster selection, visibility buffers and full-detail reference comparisons. Compare with [Apple’s tile-local deferred lighting sample](https://developer.apple.com/documentation/metal/rendering-a-scene-with-deferred-lighting-in-swift).

## Lighting and materials

- [CORTAO](https://github.com/theagentd/CORTAO), [XeGTAO](https://github.com/GameTechDev/XeGTAO) and [Bevy SSAO](https://docs.rs/bevy/latest/bevy/pbr/struct.ScreenSpaceAmbientOcclusion.html) — compare thin occluders, sloped surfaces and camera motion. The reference CORTAO shaders use HLSL and GLSL.
- [Parallax occlusion mapping](https://learnopengl.com/Advanced-Lighting/Parallax-Mapping) — evaluate apparent relief against true contact geometry.
- [Bevy volumetric fog](https://bevy.org/examples/3d-rendering/volumetric-fog/), [Guerrilla’s production postmortem](https://www.guerrilla-games.com/media/News/Files/Valient_Killzone_Shadow_Fall_Demo_Postmortem.pdf) and [screen-space scattering example](https://www.fab.com/listings/a670ac7b-392f-4ce0-ab5f-87a441d5ebb7) — compare how fog responds to the giant’s moving shadow.
- [SIGGRAPH 2025](https://advances.realtimerendering.com/s2025/) and [SIGGRAPH 2026](https://advances.realtimerendering.com/s2026/index.html) — explore real-time lighting, adaptive sampling and volumetrics once the baseline is measured.
- [Pixel Nets demos](https://github.com/kornellvarga/pixel-nets-demos) — optional material-response experiment. The author reserves rights to the implementation.

## Measurement

- [Agner Fog’s optimization manuals](https://www.agner.org/optimize/) — see *Optimizing software in C++*, especially the profiling and data-cache discussions. Apply the measurement principles to Rust and verify hardware-specific conclusions independently on ARM.
- [Tracy](https://github.com/wolfpld/tracy) — candidate for connecting CPU work to frame spikes. Pair with GPU captures and the [replay protocol](performance.md).
