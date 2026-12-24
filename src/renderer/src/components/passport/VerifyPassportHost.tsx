// Prompt 186 (GA-3) - the ONE place `Verify passport` is rendered: the top of the app, after the Settings window (so it is drawn above it). Opened by `openVerifyPassport()`.
import { closeVerifyPassport, useVerifyPassportOpen } from '../../state/verifyPassport'
import VerifyPassportDialog from './VerifyPassportDialog'

function VerifyPassportHost(): JSX.Element | null {
  const open = useVerifyPassportOpen()
  return open ? <VerifyPassportDialog onClose={closeVerifyPassport} /> : null
}

export default VerifyPassportHost
