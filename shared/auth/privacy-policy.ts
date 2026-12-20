export type PrivacyFields = {
  controller_name: string;
  domicile: string;
  arco_email: string;
  notice_text: string;
  source_reference: string;
};

export type PublishedPrivacyPolicy = Omit<PrivacyFields, 'source_reference'> & {
  revision: number;
  published_at: string;
};

export type PrivacyRevision = PrivacyFields & {
  revision: number;
  action: 'draft' | 'publish' | 'withdraw';
  recorded_at: string;
};

export type PrivacyAdminState = {
  latest: PrivacyRevision | null;
  published: PublishedPrivacyPolicy | null;
};
