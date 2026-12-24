// Project-local source assets for the Figure Grid Shapes tab. They are intentionally not images
// library rows: using an icon creates a separate ordinary image/crop cell through §10.4.1.

export const SHAPE_ICON_DRAG_MIME_TYPE = 'application/x-blotstudio-shape-icon-id'

export interface ShapeIcon {
  id: string
  name: string
  mimeType: 'image/png'
  width: number
  height: number
  thumbnailDataUrl: string
  createdAt: string
}

export interface ShapeIconsApi {
  list(): Promise<ShapeIcon[]>
  createFromPath(filePath: string): Promise<ShapeIcon>
  getPngData(id: string): Promise<ArrayBuffer | undefined>
  remove(id: string): Promise<void>
}
