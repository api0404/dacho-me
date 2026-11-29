# FaceIQ Landmarking — Canonical Measurement Definitions

Purpose: canonical measurement IDs, required manual landmarks, derived construction requirements, and formulas for the dacho.me `/landmarking` tool.

Conventions:
- `H(A,B)` = absolute horizontal distance between A and B in the oriented/anatomical coordinate system.
- `V(A,B)` = absolute vertical distance between A and B in the oriented/anatomical coordinate system.
- `d(A,B)` = Euclidean distance.
- `angle(A,B,C)` = interior angle ABC at B.
- `angle(line1,line2)` = smaller/oriented angle between two lines as specified.
- `signedAngle(A→B, horizontal)` = signed line angle after orientation normalization.
- `distPerpSigned(P, A→B)` = signed perpendicular distance from P to line A→B.
- `mean(...)` = arithmetic mean.
- `s` = millimeters per image pixel based on the project's selected calibration.
- Percent measurements multiply the ratio by 100.
- Orientation-dependent measurements must use the project's selected reference plane (prefer FaceIQ-compatible FH where specified, otherwise the project's Estimated FH).
- Keep raw pixel/normalized/anatomical coordinates and do not round internally.

Important:
- FaceIQ's own absolute-mm values may use its own photographic scaling assumptions. dacho.me should instead use the project's explicit calibration.
- Do not claim these are skeletal/cephalometric measurements when the inputs are photographic soft-tissue landmarks.
- Supporting measurements are retained but should be labeled `supporting` and excluded from a FaceIQ-style Harmony aggregate unless intentionally enabled.

# FRONT — 36

## Facial thirds / global shape

### 1. topThird
Name: Top Third
Landmarks: `Tr`, derived `BrowLevel`, `Me`
Formula:
`V(Tr, BrowLevel) / V(Tr, Me) * 100`

### 2. middleThird
Name: Middle Third
Landmarks: derived `BrowLevel`, `NasalBase` (or configured FaceIQ nose-base reference), `Tr`, `Me`
Formula:
`V(BrowLevel, NasalBase) / V(Tr, Me) * 100`

### 3. lowerThird
Name: Lower Third
Landmarks: `NasalBase`, `Me`, `Tr`
Formula:
`V(NasalBase, Me) / V(Tr, Me) * 100`

### 4. faceWidthToHeightRatio
Name: Face Width to Height Ratio (FWHR)
Landmarks: `ZyL`, `ZyR`, `CupidPeakL`, `CupidPeakR`; derived `BrowLevel`, `UpperLipCenter = midpoint(CupidPeakL,CupidPeakR)`
Formula:
`H(ZyL, ZyR) / V(BrowLevel, UpperLipCenter)`

### 5. totalFacialWidthToHeightRatio
Name: Total Facial Width to Height Ratio
Landmarks: `Tr`, `Me`, `ZyL`, `ZyR`
Formula:
`V(Tr, Me) / H(ZyL, ZyR)`
Note: despite the name, this FaceIQ-style construction is height divided by width.

### 6. midfaceRatio
Name: Midface Ratio
Landmarks: `PuL`, `PuR`, `CupidPeakL`, `CupidPeakR`
Derived: `PupilLevel = mean(y(PuL), y(PuR))`; `UpperLipCenter = midpoint(CupidPeakL,CupidPeakR)`
Formula:
`H(PuL, PuR) / V(PupilLevel, UpperLipCenter)`

### 7. bitemporalWidth
Name: Bitemporal Width
Landmarks: `TempleL`, `TempleR`, `ZyL`, `ZyR`
Formula:
`H(TempleL, TempleR) / H(ZyL, ZyR) * 100`

### 8. cheekboneHeight
Name: Cheekbone Height
Landmarks: `ZyL`, `ZyR`, `PuL`, `PuR`, `CupidPeakL`, `CupidPeakR`
Derived:
`ZyLevelY = mean(y(ZyL), y(ZyR))`
`PupilLevelY = mean(y(PuL), y(PuR))`
`UpperLipCenter = midpoint(CupidPeakL,CupidPeakR)`
Formula:
`V(UpperLipCenter,ZyLevel) / V(UpperLipCenter,PupilLevel) * 100`

## Eyes / brows

### 9. eyeSeparationRatio
Name: Eye Separation Ratio (ESR)
Landmarks: `PuL`, `PuR`, `ZyL`, `ZyR`
Formula:
`H(PuL, PuR) / H(ZyL, ZyR) * 100`

### 10. eyeAspectRatio
Name: Eye Aspect Ratio
Landmarks: `EnL`, `ExL`, `UpperLidL`, `LowerLidL`, `EnR`, `ExR`, `UpperLidR`, `LowerLidR`
Formula:
`mean( H(EnL,ExL) / V(UpperLidL,LowerLidL), H(EnR,ExR) / V(UpperLidR,LowerLidR) )`

### 11. oneEyeApartTest
Name: One Eye Apart Test
Landmarks: `EnL`, `EnR`, `OuterHoodL`, `OuterHoodR`
Formula:
`H(EnL,EnR) / mean(H(EnL,OuterHoodL), H(EnR,OuterHoodR))`

### 12. lateralCanthalTilt
Name: Lateral Canthal Tilt
Landmarks: `EnL`, `ExL`, `EnR`, `ExR`
Formula:
`mean(signedAngle(EnL→ExL, horizontal), signedAngle(EnR→ExR, horizontal))`
Sign: positive when the outer canthus is superior to the inner canthus after orientation normalization.

### 13. eyebrowTilt
Name: Eyebrow Tilt
Landmarks: `BrowInnerL`, `BrowArchL`, `BrowInnerR`, `BrowArchR`
Formula:
`mean(signedAngle(BrowInnerL→BrowArchL, horizontal), signedAngle(BrowInnerR→BrowArchR, horizontal))`

### 14. eyebrowLowSetness
Name: Eyebrow Low-Setness
Landmarks: `PuL`, `PuR`, `BrowInnerL`, `BrowInnerR`, `UpperLidL/R`, `LowerLidL/R`
Formula:
`mean(abs(V(PuL,BrowInnerL)), abs(V(PuR,BrowInnerR))) / mean(V(UpperLidL,LowerLidL), V(UpperLidR,LowerLidR))`
Interpretation: numerically smaller means lower-set brows.

### 15. browThickness
Name: Brow Thickness
Type: supporting
Landmarks: `BrowUpperL`, `BrowLowerL`, `BrowInnerL`, `OuterHoodL`, `BrowUpperR`, `BrowLowerR`, `BrowInnerR`, `OuterHoodR`
Formula:
`mean( V(BrowUpperL,BrowLowerL) / H(BrowInnerL,OuterHoodL), V(BrowUpperR,BrowLowerR) / H(BrowInnerR,OuterHoodR) ) * 100`

### 16. browLengthToFaceWidthRatio
Name: Brow Length to Face Width Ratio
Landmarks: `BrowInnerL`, `BrowTailL`, `BrowInnerR`, `BrowTailR`, `ZyL`, `ZyR`
Formula:
`(H(BrowInnerL,BrowTailL) + H(BrowInnerR,BrowTailR)) / H(ZyL,ZyR)`

### 17. upperEyelidExposure
Name: Upper Eyelid Exposure
Type: supporting
Landmarks: `UpperLidL`, `LidCreaseL`, `LowerLidL`, `UpperLidR`, `LidCreaseR`, `LowerLidR`
Formula:
`mean( V(UpperLidL,LidCreaseL) / V(UpperLidL,LowerLidL), V(UpperLidR,LidCreaseR) / V(UpperLidR,LowerLidR) )`

## Nose

### 18. noseTipPosition
Name: Nose Tip Position
Landmarks: `NoseBottom`, `NasalBase`
Formula:
`(y(NoseBottom) - y(NasalBase)) * s`
Preserve sign according to oriented image convention.

### 19. intercanthalNasalWidthRatio
Name: Intercanthal–Nasal Width Ratio
Landmarks: `AlL`, `AlR`, `EnL`, `EnR`
Formula:
`H(AlL,AlR) / H(EnL,EnR)`

### 20. noseBridgeToNoseWidth
Name: Nose Bridge to Nose Width
Landmarks: `AlL`, `AlR`, `BridgeL`, `BridgeR`
Formula:
`H(AlL,AlR) / H(BridgeL,BridgeR)`
Note: FaceIQ-style naming is counterintuitive; the numerator is nasal-base/alar width.

### 21. ipsilateralAlarAngle
Name: Ipsilateral Alar Angle (IAA)
Landmarks: `OuterHoodL`, `NoseBottom`, `OuterHoodR`
Formula:
`angle(OuterHoodL, NoseBottom, OuterHoodR)`

### 22. midfaceJawAngleDifference
Name: Midface–Jaw Angle Difference
Landmarks: all landmarks required for `ipsilateralAlarAngle` and `jawFrontalAngle`
Formula:
`abs(ipsilateralAlarAngle - jawFrontalAngle)`

## Mouth / lips

### 23. lipThickness
Name: Lip Thickness
Type: supporting
Landmarks: `CupidPeakL`, `CupidPeakR`, `Li`, `NasalBase`, `Me`; derived `UpperLipCenter`
Formula:
`V(UpperLipCenter,Li) / V(NasalBase,Me) * 100`

### 24. lowerLipToUpperLipRatio
Name: Lower Lip to Upper Lip Ratio
Landmarks: `CupidPeakL`, `CupidPeakR`, `Sto`, `Li`; derived `UpperLipCenter`
Formula:
`V(Sto,Li) / V(UpperLipCenter,Sto)`

### 25. cupidsBowDepth
Name: Cupid's Bow Depth
Landmarks: `CupidPeakL`, `CupidPeakR`, `CupidDip`
Derived:
`CupidPeakY = mean(y(CupidPeakL), y(CupidPeakR))`
Formula:
`abs(y(CupidDip) - CupidPeakY) * s`

### 26. mouthToNoseWidthRatio
Name: Mouth-to-Nose Width Ratio
Landmarks: `ChL`, `ChR`, `AlL`, `AlR`
Formula:
`H(ChL,ChR) / H(AlL,AlR)`

### 27. interpupillaryMouthWidthRatio
Name: Interpupillary-Mouth Width Ratio
Landmarks: `ChL`, `ChR`, `PuL`, `PuR`
Formula:
`H(ChL,ChR) / H(PuL,PuR)`

### 28. mouthCornerPosition
Name: Mouth Corner Position
Landmarks: `ChL`, `ChR`, `Sto`
Formula:
`mean(y(Sto)-y(ChL), y(Sto)-y(ChR)) * s`
Preserve sign convention in export.

### 29. chinToPhiltrumRatio
Name: Chin-to-Philtrum Ratio
Landmarks: `Li`, `Me`, `Sn`, `CupidPeakL`, `CupidPeakR`; derived `UpperLipCenter`
Formula:
`V(Li,Me) / V(Sn,UpperLipCenter)`

## Jaw / ears / neck

### 30. jawFrontalAngle
Name: Jaw Frontal Angle (JFA)
Landmarks: `GoL`, `ChinBorderL`, `GoR`, `ChinBorderR`
Formula:
`180deg - angle_between_vectors(GoL→ChinBorderL, GoR→ChinBorderR)`

### 31. jawSlope
Name: Jaw Slope
Landmarks: `CheekL`, `GoL`, `ChinBorderL`, `CheekR`, `GoR`, `ChinBorderR`
Formula:
`mean(angle(CheekL,GoL,ChinBorderL), angle(CheekR,GoR,ChinBorderR))`

### 32. bigonialWidth
Name: Bigonial Width
Landmarks: `GoL`, `GoR`, `ZyL`, `ZyR`
Formula:
`H(GoL,GoR) / H(ZyL,ZyR) * 100`

### 33. lowerThirdProportion
Name: Lower Third Proportion
Landmarks: `NasalBase`, `Sto`, `Me`
Formula:
`V(NasalBase,Sto) / V(NasalBase,Me) * 100`

### 34. earProtrusionRatio
Name: Ear Protrusion Ratio
Landmarks: `OuterEarL`, `EarCheekRefL`, `OuterEarR`, `EarCheekRefR`, `ZyL`, `ZyR`
Formula:
`mean(abs(x(OuterEarL)-x(EarCheekRefL)), abs(x(OuterEarR)-x(EarCheekRefR))) / H(ZyL,ZyR) * 100`

### 35. earProtrusionAngle
Name: Ear Protrusion Angle
Landmarks: `OuterEarL`, `EarAngleRefL`, `OuterEarR`, `EarAngleRefR`
Formula:
`mean(angle(OuterEarL→EarAngleRefL, vertical), angle(OuterEarR→EarAngleRefR, vertical))`
Implementation note: preserve the exact chosen FaceIQ-compatible photographic construction consistently in UI help text.

### 36. neckWidth
Name: Neck Width
Landmarks: `NeckL`, `NeckR`, `GoL`, `GoR`
Formula:
`H(NeckL,NeckR) / H(GoL,GoR) * 100`

# SIDE PROFILE — 35

## Forehead / upper third

### 1. browridgeInclinationAngle
Name: Browridge Inclination Angle
Landmarks: `Tr`, `G`
Formula:
`acuteAngle(Tr→G, vertical)`

### 2. nasofrontalAngle
Name: Nasofrontal Angle
Landmarks: `G`, `N`, `Supratip`
Formula:
`angle(G,N,Supratip)`

### 3. upperForeheadSlope
Name: Upper Forehead Slope
Landmarks: `Tr`, `G`, `UpperForehead`
Formula:
`angle(Tr,G,UpperForehead)`

### 4. browBossingAngle
Name: Brow Bossing Angle
Type: supporting
Landmarks: `N`, `G`
Derived: vertical ray superior from N
Formula:
`angle(verticalAboveN, N, G)`

## Global profile / eye / midface

### 5. facialConvexityNasion
Name: Facial Convexity (Nasion)
Landmarks: `N`, `Sn`, `Pg`
Formula:
`angle(N,Sn,Pg)`
Export the explicit angle convention used; do not silently switch to `180-angle`.

### 6. facialConvexityGlabella
Name: Facial Convexity (Glabella)
Landmarks: `G`, `Sn`, `Pg`
Formula:
`angle(G,Sn,Pg)`
Export the explicit angle convention used.

### 7. totalFacialConvexity
Name: Total Facial Convexity
Landmarks: `G`, `Prn`, `Pg`
Formula:
`angle(G,Prn,Pg)`

### 8. facialDepthToHeightRatio
Name: Facial Depth to Height Ratio
Landmarks: `Trg`, `Sn`, `N`, `Sl`
Formula:
`d(Trg,Sn) / d(N,Sl)`

### 9. orbitalVector
Name: Orbital Vector
Landmarks: `Or`, `CornealApex`
Formula:
`(x(Or) - x(CornealApex)) * s`
Preserve sign convention in export.

### 10. interiorMidfaceProjectionAngle
Name: Interior Midface Projection Angle
Landmarks: `Subalare`, `LateralEyelidEndpoint`
Formula:
`acuteAngle(Subalare→LateralEyelidEndpoint, horizontal)`
Equivalent magnitude form: `atan2(abs(dy), abs(dx))`.

### 11. zAngle
Name: Z Angle
Landmarks: `Pg`, `UL`, reference Frankfort plane
Formula:
`angle(Pg→UL, FrankfortPlane)`

### 12. anteriorFacialDepth
Name: Anterior Facial Depth
Landmarks: `Trg`, `Subalare`, `LowerEyelidPoint`
Formula:
`angle(Trg,Subalare,LowerEyelidPoint)`

### 13. eyeProtrusion
Name: Eye Protrusion
Type: supporting
Landmarks: `CornealApex`, `LowerEyelidPoint`
Formula:
`(x(CornealApex) - x(LowerEyelidPoint)) * s`
Preserve sign convention in export.

## Nose

### 14. nasalProjection
Name: Nasal Projection
Landmarks: `Subalare`, `Prn`, `Rhinion`, `N`
Derived: `ExtendedDorsumPoint`
Construction:
- Create the FaceIQ dorsum line through `Prn` and `Rhinion`.
- Extend it to the configured nasal-root/N reference level to obtain `ExtendedDorsumPoint`.
Formula:
`H(Subalare,Prn) / d(Prn,ExtendedDorsumPoint)`

### 15. nasalTipAngle
Name: Nasal Tip Angle
Landmarks: `Supratip`, `Prn`, `Infratip`
Formula:
`angle(Supratip,Prn,Infratip)`

### 16. noseTipRotationAngle
Name: Nose Tip Rotation Angle
Landmarks: `Sn`, `Cm`, reference Frankfort plane
Formula:
`signedAngle(Sn→Cm, FrankfortPlane)`

### 17. nasolabialAngle
Name: Nasolabial Angle
Landmarks: `Cm`, `Sn`, `UL`
Formula:
`angle(Cm,Sn,UL)`

### 18. nasofacialAngle
Name: Nasofacial Angle
Landmarks: `Prn`, `N`, `Pg`
Formula:
`acuteAngle(N→Prn, N→Pg)` / equivalent FaceIQ-oriented angle at N.
Store the exact orientation convention in metadata.

### 19. nasomentalAngle
Name: Nasomental Angle
Landmarks: `N`, `Prn`, `Pg`
Formula:
`angle(N,Prn,Pg)`

### 20. nasalWidthToHeightRatio
Name: Nasal Width-to-Height Ratio
Landmarks: `Prn`, `Subalare`, `CornealApex`
Formula:
`abs(x(Prn)-x(Subalare)) / abs(y(CornealApex)-y(Prn))`

### 21. frankfortTipAngle
Name: Frankfort-tip Angle
Landmarks: `Sn`, `Prn`, reference Frankfort plane
Formula:
`abs(angle(Sn→Prn, FrankfortPlane))`

## Lips

FaceIQ-style sign convention for lip-line measurements:
- positive = lip is posterior/behind the aesthetic line
- negative = lip is anterior/in front of the aesthetic line

### 22. lowerLipSLine
Name: Lower Lip S-Line Position
Landmarks: `Sn`, `Prn`, `Pg`, `LL`
Derived: `SLineNasalPoint = midpoint(Sn,Prn)`
Formula:
`distPerpSigned(LL, SLineNasalPoint→Pg) * s`

### 23. upperLipSLine
Name: Upper Lip S-Line Position
Landmarks: `Sn`, `Prn`, `Pg`, `UL`
Derived: `SLineNasalPoint = midpoint(Sn,Prn)`
Formula:
`distPerpSigned(UL, SLineNasalPoint→Pg) * s`

### 24. lowerLipELine
Name: Lower Lip E-Line Position
Landmarks: `Prn`, `Pg`, `LL`
Formula:
`distPerpSigned(LL, Prn→Pg) * s`
Sign: positive posterior, negative anterior.

### 25. upperLipELine
Name: Upper Lip E-Line Position
Landmarks: `Prn`, `Pg`, `UL`
Formula:
`distPerpSigned(UL, Prn→Pg) * s`
Sign: positive posterior, negative anterior.

### 26. lowerLipBurstoneLine
Name: Lower Lip Burstone Line
Landmarks: `Sn`, `Pg`, `LL`
Formula:
`distPerpSigned(LL, Sn→Pg) * s`

### 27. upperLipBurstoneLine
Name: Upper Lip Burstone Line
Landmarks: `Sn`, `Pg`, `UL`
Formula:
`distPerpSigned(UL, Sn→Pg) * s`

### 28. holdawayHLine
Name: Holdaway H Line
Landmarks: `UL`, `Pg`, `LL`
Formula:
`distPerpSigned(LL, UL→Pg) * s`

### 29. mentolabialAngle
Name: Mentolabial Angle
Landmarks: `LL`, `Sl`, `Pg`
Formula:
`angle(LL,Sl,Pg)`

## Jaw / neck

Derived FaceIQ jaw construction:
- `RamusLine = EarNotch → UpperGonion`
- `MandibleLine = ChinBottom → LowerGonion`
- `ConstructedGo = intersection(RamusLine, MandibleLine)`

### 30. gonialAngle
Name: Gonial Angle
Landmarks: `EarNotch`, `UpperGonion`, `LowerGonion`, `ChinBottom`
Formula:
`angle_between_lines(RamusLine, MandibleLine)`
Use the internal gonial angle convention matching the FaceIQ guide.

### 31. mandibularPlaneAngle
Name: Mandibular Plane Angle
Landmarks: `LowerGonion`, `ChinBottom`, selected horizontal/reference plane
Formula:
`acuteAngle(LowerGonion↔ChinBottom, reference horizontal)`
For FaceIQ compatibility, use the oriented image/FH-derived horizontal as configured.

### 32. ramusToMandibleRatio
Name: Ramus to Mandible Ratio
Landmarks: `Trg`, `EarNotch`, `UpperGonion`, `LowerGonion`, `ChinBottom`
Derived:
`ConstructedGo`
`ChinVerticalIntersection` = intersection of `MandibleLine` with the configured vertical through the chin endpoint/construction used by the FaceIQ guide.
Formula:
`d(Trg,ConstructedGo) / d(ConstructedGo,ChinVerticalIntersection)`
Implementation note: expose the construction overlay so the measurement can be visually audited.

### 33. gonionToMouthLine
Name: Gonion-to-Mouth Line
Landmarks: `EarNotch`, `UpperGonion`, `LowerGonion`, `ChinBottom`, `MouthCorner`
Derived: `ConstructedGo`
Formula:
`(y(ConstructedGo) - y(MouthCorner)) * s`
Preserve sign convention.

### 34. chinPositionRelativeToFrankfort
Name: Chin Position Relative to Frankfort Plane
Landmarks: `N`, `Pg`, selected Frankfort plane
Construction:
Orient/transform coordinates to the selected FH reference.
Formula:
`(x(Pg) - x(N)) * s`
Sign: positive anterior, negative posterior.

### 35. submentalCervicalAngle
Name: Submental Cervical Angle
Landmarks: `Me`, `CervicalPoint`, `NeckPoint`
Formula:
`angle(Me,CervicalPoint,NeckPoint)`

# REFERENCE PLANE SUPPORT

The app must support at least:
1. `Estimated FH (Ex–Trg)`:
   - manual points: `Ex`, `Trg`
   - population default offset: `17.6°`
   - editable custom offset
   - export raw Ex–Trg angle, offset, source, and final estimated FH angle
2. `Trg–Or photographic reference`
3. Optional manually supplied/custom FH angle/reference.

Never label an estimated photographic reference simply as "true skeletal Frankfort".

# IMPLEMENTATION REQUIREMENTS

- Measurement definitions must live in centralized typed data, not scattered across UI components.
- Each definition should include:
  - `id`
  - `name`
  - `view`
  - `type` (`harmony` or `supporting`)
  - `unit`
  - `requiredLandmarks`
  - `derivedConstructions`
  - `formulaDescription`
  - calculation function
  - sign convention where applicable
- If a required landmark is missing, return measurement status `incomplete`, not `0`, `NaN`, or a guessed value.
- Each measurement panel entry should provide a "Show construction" action that overlays the exact points/lines used.
- Persist and export the exact measurement-definition version.
