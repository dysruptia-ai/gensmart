import AdminNewsletterEditor from '@/components/app/Admin/AdminNewsletterEditor';
import { newsletterPostOptions } from '@/lib/newsletter-posts';

/** Campaña nueva: no existe en la base hasta el primer "Guardar" (el editor la crea entonces). */
export default function AdminNewsletterNewCampaignPage() {
  return <AdminNewsletterEditor id={null} posts={newsletterPostOptions()} />;
}
