import { LegalPage } from '../components/marketing/LegalPage';
import { SECURITY_POLICY } from '../lib/legal-content';

export default function SecurityPolicy() {
  return <LegalPage doc={SECURITY_POLICY} current="/security-policy" />;
}
