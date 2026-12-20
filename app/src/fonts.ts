import shrikhand from '@fontsource/shrikhand/files/shrikhand-latin-400-normal.woff2'
import barlow600 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2'
import barlow700 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2'
import barlow800 from '@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2'

const FACES = [['Shrikhand', '400', shrikhand], ['Barlow Condensed', '600', barlow600], ['Barlow Condensed', '700', barlow700], ['Barlow Condensed', '800', barlow800]] as const

/** Cards are drawn to pictures, so the lettering has to be loaded before anything is drawn. A font that fails is skipped. */
export const fontsReady = () => Promise.allSettled(FACES.map(async ([family, weight, url]) => document.fonts.add(await new FontFace(family, `url(${url})`, { weight }).load())))
