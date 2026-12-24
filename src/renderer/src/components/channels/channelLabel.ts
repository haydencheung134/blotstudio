import type { ImageRow } from '../../../../shared/imageTypes'

// Channel titles are image metadata, while C1/C2/etc. are fixed ordered set slots. Centralizing
// this formatting keeps title changes consistent across every channel-facing surface.
export function formatChannelLabel(channel: Pick<ImageRow, 'channel_slot' | 'channel_title'>): string {
  const slot = channel.channel_slot ?? 'Channel'
  return channel.channel_title ? `${slot}: ${channel.channel_title}` : slot
}
