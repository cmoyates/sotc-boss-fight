# Design terms that apply to TOLL

A shared vocabulary for everyone building the game. Each entry gives the definition, what it means here, and who acts on
it. Terms marked *(adapted)* use the idea behind the term, not its literal meaning. Numbers are starting points, not
rules: measure and play before keeping them.

| Term | Definition | In TOLL | Owner |
|---|---|---|---|
| **Invisible tutorial** | The level teaches a mechanic through safe use, without announcing a lesson. | There is no text. Near the spawn, a 3-4 m mossy climb and one loose old stay teach that a single held button both climbs and draws stays. A failed try costs under 5 s. | Terrain, player, lead |
| **Hit confirmation** | Immediate feedback that an action connected, scaled to its importance. | The heave on a stay is our "hit". It must be felt in the body, the spike, the creature, the sound and the controller together. An ordinary jump must never feel stronger than the giant's step. | Player, audio, creature, lead |
| **Momentum preservation** | Skilled movement keeps the speed already earned. | Slopes are the source of speed. Rolls and slides carry it on. Jumping on flat ground must not create it. | Player |
| **Input buffering** | A slightly early press is remembered and fires when it becomes legal. | A jump pressed during a roll, vault or mantle is held until that move allows it. | Player |
| **Coyote time** | A jump still works just after leaving an edge. | 0.12 s, kept. Also remember a moving limb's best recent velocity for about 0.1 s. | Player |
| **Oneshot protection** *(adapted)* | A rule that stops one hit from taking a healthy player straight to defeat. | Height is what the player loses. There are at least 0.5 s between a hand slipping and a full throw, and the creature shows its intent first. | Player, creature |
| **Bullet magnetism** *(adapted)* | Shots bend slightly toward a target near the reticle. | With grip held, a leap bends by at most 1.5 m/s toward a hold it would pass within 1.2 m of. Never against the stick. | Player |
| **Air strafing** | Gaining speed by steering in mid-air. | Something to keep out, because it would bypass the terrain. Steering is fine, speed gain is not. | Player |
| **Active ragdolls** | Physics bodies that still try to hold a pose. | Only for hanging, tumbling and being shaken: spring-driven limbs over the simple physics core, not a full ragdoll. | Player |
| **Weight transfer** | Load moves from one limb to another before a movement. (Animation meaning, not vehicle physics.) | The creature shifts before every step, and longer before loading an injured leg. The human player shifts hips over the standing foot. | Creature, player |
| **Silhouette readability** | A shape is identifiable from its outline alone. | Posture replaces a health bar. Every mood and injury must read as black on white at 500, 200 and 60 m. | Sculpture, creature |
| **Sightlines** | What can be seen from where. | They shape the views and the creature's awareness. Crouching still in tall grass hides the player. | Creature, terrain |
| **Visual weenies** | Landmarks that pull people toward them. | The creature, tower, gate and moon replace objective markers. The hand at the spawn must be recognisable from the fallen bell, because one ending is there. | Terrain, sculpture |
| **The 40 second rule** *(adapted)* | Players should notice something new about every 40 seconds. | A check on the quiet opening. The silent ending is exempt. | Terrain, wildlife, creature |
| **Systemic interactions** | Shared rules let objects affect each other without scripting. | Wind, noise and weight connect everything: a toll masks noise, birds and small animals react to weight, falling masonry disturbs water. | Creature, wildlife, debris, audio |
| **AI director** *(adapted)* | A system paces pressure and rest from player stress. | There is no hidden director. The creature simply calms for about 10 s after it has thrown the player. | Creature |
| **Diegetic UI** | Information exists inside the fiction. | Shaking arms, breath and controller rumble are the only stamina display, in clear stages at 0.5, 0.25 and 0.1. | Player, audio |
| **Audio ducking** | One sound automatically lowers others. | The toll, first notice and drawing a stay own the mix while they happen. | Audio |
| **Sound occlusion** | Geometry between source and listener muffles a sound. | Pillars and the creature's own body muffle the bell, the head and the feet. | Audio |
| **Audio prioritization** | The most important sounds win when many compete. | Toll and voice first, then grip and breath, the nearest foot, joints, debris. | Audio |

Not used: favor the shooter, drift forgiveness, loot gradient, variable ratio rewards, pity timer, economy sink,
encumbrance, rubber banding.
