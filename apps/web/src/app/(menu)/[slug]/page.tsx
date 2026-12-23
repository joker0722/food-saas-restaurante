import { DigitalMenuClient } from '@/components/DigitalMenuClient';

export default async function TenantMenuPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <DigitalMenuClient slug={slug} />;
}
