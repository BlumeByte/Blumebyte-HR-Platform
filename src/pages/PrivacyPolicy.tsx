import { LegalPage } from '../components/marketing/LegalPage';
import { PRIVACY_POLICY } from '../lib/legal-content';

export default function PrivacyPolicy() {
  return <LegalPage doc={PRIVACY_POLICY} current="/privacy-policy" />;
}
