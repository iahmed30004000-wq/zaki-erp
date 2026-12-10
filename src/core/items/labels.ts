/** The words of the item model's fixed choices (02 §2). The choices themselves are the plan's vocabulary; every list a person edits is data. */
export const SOURCING = ['IN_HOUSE', 'FACTORY', 'READY', 'MIXED'] as const;
export type Sourcing = (typeof SOURCING)[number];
export const SOURCING_LABEL: Record<Sourcing, string> = {
  IN_HOUSE: 'تصنيع عنا',
  FACTORY: 'تصنيع كامل بالمصنع',
  READY: 'جاهز',
  MIXED: 'الاثنين',
};
export const KINDS = ['PRODUCT', 'MATERIAL'] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_LABEL: Record<Kind, string> = { PRODUCT: 'منتج', MATERIAL: 'مادة أو إكسسوار' };
export const LINK_LABEL: Record<string, string> = { AUTO_SKU: 'نفس الرمز', AUTO_PAIR: 'توأم', AUTO_NAME: 'نفس الاسم', MANUAL: 'يدوي' };
