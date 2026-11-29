# FaceIQ Landmarking — Canonical Manual Landmark List

Purpose: canonical manual-click landmark definitions for the dacho.me `/landmarking` tool.

Rules:
- These are manually placed landmarks only.
- Do not create manual points for derived construction points/levels/lines.
- Keep Front and Side landmark namespaces separate where the same short name could mean a different photographic construction.
- Preserve these IDs in project persistence and exports.
- If the current app already contains an equivalent point under another name, migrate/alias it rather than silently duplicating semantics.
- `A`, `B`, `RamusAnterior`, `RamusPosterior`, and the old `RamusTop` are not required for the FaceIQ measurement set. They may remain only as optional legacy/general-purpose landmarks.

## FRONT

| ID | Name | Description |
|---|---|---|
| Tr | Trichion | Midline point where the forehead meets the visible hairline. |
| BrowLevelCenter | Brow Level Center | Central reference point representing eyebrow level for facial-thirds/FWHR calculations. Prefer deriving this from brow landmarks where possible rather than requiring a click. |
| TempleL | Left Temple | Left lateral temple point at maximum visible bitemporal width. |
| TempleR | Right Temple | Right lateral temple point at maximum visible bitemporal width. |
| PuL | Left Pupil Center | Center of the left pupil. |
| PuR | Right Pupil Center | Center of the right pupil. |
| EnL | Left Endocanthion | Inner corner of the left palpebral fissure. |
| EnR | Right Endocanthion | Inner corner of the right palpebral fissure. |
| ExL | Left Exocanthion | Anatomical outer corner of the left palpebral fissure. |
| ExR | Right Exocanthion | Anatomical outer corner of the right palpebral fissure. |
| UpperLidL | Left Upper Lid Margin | Upper eyelid margin at the location used for maximum/central vertical eye-opening height, ideally through or near pupil center. |
| UpperLidR | Right Upper Lid Margin | Right-side equivalent of UpperLidL. |
| LowerLidL | Left Lower Lid Margin | Lower eyelid margin opposite UpperLidL. |
| LowerLidR | Right Lower Lid Margin | Right-side equivalent of LowerLidL. |
| OuterHoodL | Left Outer Eyelid Hood | Lateral endpoint of the visible left eyelid hood. Do not equate this with ExL. |
| OuterHoodR | Right Outer Eyelid Hood | Lateral endpoint of the visible right eyelid hood. Do not equate this with ExR. |
| LidCreaseL | Left Upper Lid Crease | Upper eyelid crease point above the lid-margin measurement axis used for upper-eyelid exposure. |
| LidCreaseR | Right Upper Lid Crease | Right-side equivalent of LidCreaseL. |
| BrowInnerL | Left Medial Brow | Medial beginning of the visible left eyebrow. |
| BrowInnerR | Right Medial Brow | Medial beginning of the visible right eyebrow. |
| BrowArchL | Left Brow Arch | Left eyebrow arch/peak point used for brow-tilt measurement. |
| BrowArchR | Right Brow Arch | Right eyebrow arch/peak point used for brow-tilt measurement. |
| BrowTailL | Left Brow Tail | Lateral endpoint of the visible left eyebrow. |
| BrowTailR | Right Brow Tail | Lateral endpoint of the visible right eyebrow. |
| BrowUpperL | Left Brow Upper Edge | Upper brow edge at the thickness-measurement location, typically around the arch/peak. |
| BrowUpperR | Right Brow Upper Edge | Right-side equivalent of BrowUpperL. |
| BrowLowerL | Left Brow Lower Edge | Lower brow edge directly below BrowUpperL. |
| BrowLowerR | Right Brow Lower Edge | Right-side equivalent of BrowLowerL. |
| ZyL | Left Zygion | Lateral-most visible point of the left zygomatic/cheek width. |
| ZyR | Right Zygion | Lateral-most visible point of the right zygomatic/cheek width. |
| BridgeL | Left Nasal Bridge Edge | Left visible edge of the nasal bridge at the standardized bridge-width measurement height. |
| BridgeR | Right Nasal Bridge Edge | Right visible edge of the nasal bridge at the same height as BridgeL. |
| NoseBottom | Nose Bottom | Lowest central point of the visible nose contour in frontal view, used by FaceIQ for nose-tip position and IAA construction. |
| NasalBase | Nasal Base Center | Central vertical reference point of the nasal base. Keep semantically distinct from NoseBottom. |
| AlL | Left Alare | Lateral-most point of the left nasal ala. |
| AlR | Right Alare | Lateral-most point of the right nasal ala. |
| Sn | Subnasale | Midline transition between columella/nasal base and upper lip. May coincide closely with NasalBase but remains a distinct anatomical definition. |
| CupidPeakL | Left Cupid's Bow Peak | Left superior peak of the Cupid's bow. |
| CupidPeakR | Right Cupid's Bow Peak | Right superior peak of the Cupid's bow. |
| CupidDip | Cupid's Bow Dip | Central low point between the two Cupid's bow peaks. |
| Ls | Labrale Superius | Central upper-vermilion reference point. |
| Sto | Stomion | Central point of the closed lip fissure. |
| Li | Labrale Inferius | Central lower-vermilion reference point. |
| ChL | Left Cheilion | Left mouth corner. |
| ChR | Right Cheilion | Right mouth corner. |
| CheekL | Left Jaw-Slope Cheek Reference | Left visible lateral facial contour point superior to GoL used to define the upper segment of frontal jaw slope. |
| CheekR | Right Jaw-Slope Cheek Reference | Right-side equivalent of CheekL. |
| GoL | Left Gonion / Jaw Angle | Left visible jaw-angle landmark in frontal view. |
| GoR | Right Gonion / Jaw Angle | Right visible jaw-angle landmark in frontal view. |
| ChinBorderL | Left Chin Border | Left lower lateral chin/mandibular-border point used with GoL for JFA/jaw-slope direction. |
| ChinBorderR | Right Chin Border | Right-side equivalent of ChinBorderL. |
| Me | Menton | Lowest midline point of the visible chin contour. |
| OuterEarL | Left Outer Ear | Lateral-most visible point of the left ear in frontal view. |
| OuterEarR | Right Outer Ear | Lateral-most visible point of the right ear in frontal view. |
| EarCheekRefL | Left Ear-Cheek Reference | Left facial/cheek contour reference used for horizontal ear protrusion. |
| EarCheekRefR | Right Ear-Cheek Reference | Right-side equivalent of EarCheekRefL. |
| EarAngleRefL | Left Ear-Angle Reference | Left cheek/mouth-level reference for frontal ear protrusion angle. Prefer deriving from an existing contour/level if a single consistent construction is adopted. |
| EarAngleRefR | Right Ear-Angle Reference | Right-side equivalent of EarAngleRefL. |
| NeckL | Left Neck Edge | Left visible lateral neck border at the standardized neck-width level. |
| NeckR | Right Neck Edge | Right visible lateral neck border at the same level as NeckL. |

## SIDE PROFILE

| ID | Name | Description |
|---|---|---|
| Tr | Trichion | Point where the midline forehead contour meets the hairline in profile. |
| UpperForehead | Upper Forehead Point | Standardized upper-forehead contour point between Tr and the brow/glabella region, used for upper-forehead slope. |
| G | Soft-Tissue Glabella | Most prominent soft-tissue forehead/brow-ridge point superior to N. |
| N | Soft-Tissue Nasion | Deepest point of the nasal root between forehead and nasal dorsum. |
| Ex | Exocanthion | Visible lateral canthus in profile. Used by the dacho.me Ex–Trg estimated Frankfort method. |
| CornealApex | Corneal Apex | Anterior-most visible point of the cornea/eye in profile. |
| Or | Orbitale Estimate | Photographic/soft-tissue estimate of the lower orbital reference. Keep labeled as an estimate unless palpated/marked anatomically. |
| LowerEyelidPoint | Lower Eyelid Point | Standardized visible lower-eyelid contour point used for Eye Protrusion and Anterior Facial Depth. |
| LateralEyelidEndpoint | Lateral Eyelid Endpoint | Lateral endpoint of the visible eyelid/eye region in profile for interior midface projection. |
| Trg | Tragion | Visible tragion/anterior ear-opening reference. Also used by the Ex–Trg estimated Frankfort method. |
| EarNotch | Ear Notch | Standardized superior ear/jaw-side notch reference used to construct the posterior ramus/jaw-side direction in FaceIQ jaw measurements. |
| Rhinion | Rhinion | Standardized nasal-dorsum point used for the FaceIQ nasal-projection construction. |
| Supratip | Supratip | Nasal contour point immediately superior/proximal to Prn. |
| Prn | Pronasale | Most anterior point of the nasal tip. |
| Infratip | Infratip | Nasal contour point immediately inferior/caudal to Prn. |
| Cm | Columella | Point on the inferior columellar contour defining the columella/underside direction. |
| Sn | Subnasale | Deepest transition from columella/nasal base to upper lip. |
| Subalare | Subalare | Point at the alar base where the ala transitions into the upper-lip/cheek region in profile. |
| UL | Upper Lip / Labrale Superius | Most anterior/defined upper-lip point used by FaceIQ profile measurements. |
| Sto | Stomion | Visible central lip-contact point / mouth slit in profile. Optional for additional non-FaceIQ measures. |
| LL | Lower Lip / Labrale Inferius | Most anterior/defined lower-lip point used by FaceIQ profile measurements. |
| Sl | Sublabiale | Deepest point of the mentolabial fold between lower lip and chin. |
| Pg | Soft-Tissue Pogonion | Most anterior point of the soft-tissue chin contour. |
| Gn | Soft-Tissue Gnathion | Infero-anterior chin point. Not required by every FaceIQ measurement but useful as a general profile landmark. |
| Me | Menton | Lowest point of the chin contour. |
| MouthCorner | Profile Mouth Corner | Visible cheilion/mouth corner in profile, used for Gonion-to-Mouth Line. |
| UpperGonion | Upper Gonion Construction Point | Upper point of the visible posterior jaw corner used with EarNotch to define the ramus/jaw-side direction. |
| LowerGonion | Lower Gonion Construction Point | Lower point of the visible jaw corner used with ChinBottom to define the mandibular lower-border direction. |
| ChinBottom | Chin Bottom | Standardized point on the inferior chin/mandibular contour through which the FaceIQ lower-jaw line is constructed; not necessarily identical to Me. |
| CervicalPoint | Cervical Point | Deepest transition between submental contour and anterior neck contour. |
| NeckPoint | Anterior Neck Point | More caudal point along the anterior neck contour used to define neck direction. |

## DERIVED — DO NOT CLICK MANUALLY

These must be calculated from manual landmarks:

- PupilLevel
- BrowLevel
- ZygionLevel
- MouthLevel
- EyeOpeningHeightL / EyeOpeningHeightR
- ConstructedGo / JawLineIntersection
- ChinVerticalIntersection
- ExtendedDorsumPoint
- SLineNasalPoint
- FrankfortPlane
- EstimatedFrankfortPlane
- NPerpendicular
- FacialMidline
- ImageHorizontal
- ImageVertical

## Legacy / optional points

Not required for the 71 FaceIQ Harmony measurements:

- A
- B
- RamusAnterior
- RamusPosterior
- RamusTop

They may remain available under an optional "Advanced / legacy landmarks" group if useful for other analyses.
