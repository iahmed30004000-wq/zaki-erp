/**
 * Joining a campaign to what the ERP knows (02 §5.8): the order system's registry says which store a campaign belongs to, which product it sells and which ad account
 * pays for it. The product becomes an item through the link the owner (or the auto-link) made; a campaign with no product waits as «بدّها ربط بمنتج» until the owner
 * picks one — remembered in `AdCampaignMap` for the next day.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { OMS } from '../links/contract';

type Client = PrismaClient | Prisma.TransactionClient;

export interface RegistryCampaign { id: string; code: string; store_id: string; product_id: string | null; ad_account_id: string | null; platform?: string }

export async function registryCampaigns(client: Client): Promise<Map<string, RegistryCampaign>> {
  const snap = await client.registrySnapshot.findUnique({ where: { source: OMS } });
  const list = ((snap?.data as { campaigns?: RegistryCampaign[] } | null)?.campaigns ?? []).filter((c) => c && typeof c.id === 'string');
  return new Map(list.map((c) => [c.id, c]));
}

/** The item a campaign sells: what the owner picked for it, else the item tied to its product. */
export async function itemOfCampaign(client: Client, campaignRef: string, omsProductId: string | null): Promise<string | null> {
  const picked = await client.adCampaignMap.findUnique({ where: { campaignRef } });
  if (picked) return picked.itemId;
  if (!omsProductId) return null;
  return (await client.productLink.findFirst({ where: { omsProductId }, select: { itemId: true } }))?.itemId ?? null;
}

/** The ad-account wallet an account is linked to, if the owner linked it. */
export async function walletOfAccount(client: Client, adAccountRef: string | null): Promise<string | null> {
  if (!adAccountRef) return null;
  return (await client.adAccountLink.findUnique({ where: { adAccountRef } }))?.walletId ?? null;
}
