import { nativeImage, type NativeImage } from 'electron'

/** Images already made, by SF Symbol name (undefined: this Mac can't draw it). */
const images = new Map<string, NativeImage | undefined>()

/**
 * The image of an SF Symbol for a native menu item (tray menu, context menus), or undefined
 * where it can't be drawn: `nativeImage.createMenuSymbol` exists on macOS only, and an unknown
 * name gives an empty image. The item is then shown without an icon. Made once per name.
 */
export function menuSymbol(name: string): NativeImage | undefined {
  if (images.has(name)) return images.get(name)
  let image: NativeImage | undefined
  try {
    image =
      typeof nativeImage.createMenuSymbol === 'function'
        ? nativeImage.createMenuSymbol(name)
        : undefined
  } catch {
    image = undefined
  }
  if (image?.isEmpty()) image = undefined
  images.set(name, image)
  return image
}
