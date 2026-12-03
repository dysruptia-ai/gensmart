import AdminNewsletterEditor from '@/components/app/Admin/AdminNewsletterEditor';
import { newsletterPostOptions } from '@/lib/newsletter-posts';

/** Editor de una campaña guardada. */
export default async function AdminNewsletterCampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminNewsletterEditor id={id} posts={newsletterPostOptions()} />;
}
