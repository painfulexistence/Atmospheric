// `import 'pixi.js/advanced-blend-modes'` turns these on in PixiJS. Here every mode
// works without it; these classes are for using one as a filter.
import { BlendModeFilter, blendModeOptions } from '../filters/BlendModeFilter.js';

const filterFor = (mode: string): new () => BlendModeFilter =>
    class extends BlendModeFilter {
        constructor() {
            super(blendModeOptions(mode));
        }
    };

export const ColorBlend = filterFor('color');
export const ColorBurnBlend = filterFor('color-burn');
export const ColorDodgeBlend = filterFor('color-dodge');
export const DarkenBlend = filterFor('darken');
export const DifferenceBlend = filterFor('difference');
export const DivideBlend = filterFor('divide');
export const ExclusionBlend = filterFor('exclusion');
export const HardLightBlend = filterFor('hard-light');
export const HardMixBlend = filterFor('hard-mix');
export const LightenBlend = filterFor('lighten');
export const LinearBurnBlend = filterFor('linear-burn');
export const LinearDodgeBlend = filterFor('linear-dodge');
export const LinearLightBlend = filterFor('linear-light');
export const LuminosityBlend = filterFor('luminosity');
export const NegationBlend = filterFor('negation');
export const OverlayBlend = filterFor('overlay');
export const PinLightBlend = filterFor('pin-light');
export const SaturationBlend = filterFor('saturation');
export const SoftLightBlend = filterFor('soft-light');
export const SubtractBlend = filterFor('subtract');
export const VividLightBlend = filterFor('vivid-light');
