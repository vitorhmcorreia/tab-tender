/**
 * Tracking parameters, compiled for this project from vendors' public documentation
 * and from looking at real links. It is deliberately not derived from the ClearURLs
 * rules, which are LGPL (see DECISIONS.md, D7).
 *
 * To be listed, a parameter must be safe to lose: if removing it can change what the
 * page shows, it does not belong here.
 */

/** Exact names, compared case-insensitively. A trailing `*` matches a prefix. */
export const GLOBAL_PARAMS: readonly string[] = [
  // Google Analytics and Ads
  'utm_*',
  '_ga',
  '_ga_*',
  '_gl',
  '_gac',
  '_gac_*',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'gad_source',
  'gad_campaignid',
  'srsltid',
  // Matomo / Piwik
  'mtm_*',
  'matomo_*',
  'pk_campaign',
  'pk_kwd',
  'pk_keyword',
  'pk_source',
  'pk_medium',
  'pk_content',
  'pk_cid',
  'piwik_*',
  // Meta
  'fbclid',
  'fb_action_ids',
  'fb_action_types',
  'fb_source',
  'fb_ref',
  'igshid',
  'igsh',
  'mibextid',
  // Other ad and social networks
  'msclkid',
  'yclid',
  'ysclid',
  '_openstat',
  'twclid',
  'ref_src',
  'ttclid',
  'li_fat_id',
  'epik',
  'sccid',
  'rdt_cid',
  'tblci',
  'dicbo',
  'ob_click_id',
  'irclickid',
  'irgwc',
  'rb_clickid',
  'zanpid',
  '_branch_match_id',
  '_branch_referrer',
  'wickedid',
  's_kwcid',
  'ef_id',
  // E-mail and marketing automation
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  '__hstc',
  '__hssc',
  '__hsfp',
  'hsCtaTracking',
  'hsa_*',
  'mkt_tok',
  '_kx',
  'vero_id',
  'vero_conv',
  'oly_anon_id',
  'oly_enc_id',
  '__s',
  'dm_i',
  'ck_subscriber_id',
  'ml_subscriber',
  'ml_subscriber_hash',
  'sfmc_*',
  'nr_email_referer',
  '_bta_tid',
  '_bta_c',
  '_ke',
  'trk_contact',
  'trk_module',
  'trk_sid',
  'redirect_log_mongo_id',
  // Publishers and web analytics
  'xtor',
  'at_medium',
  'at_campaign',
  'at_custom*',
  'wt_zmc',
  'wt_mc',
  'ncid',
  'cmpid',
  'sc_cid',
  's_cid',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig',
];

/**
 * Parameters that a site adds to its own address, often to notice that it has already
 * redirected. Harmless to drop from a saved link. Dropped while the page loads, the site
 * would add them again, forever.
 */
export const SITE_MARKERS: ReadonlySet<string> = new Set([
  '_rdr',
  '_rdc',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig',
  'towww',
  'redig',
  'rdt',
  '_r',
  'nd',
  'originalsubdomain',
]);

/**
 * `host`, `path` and `lastPart` are pieces of a regular expression, because the browser's
 * own rules (`clean-rules.ts`) are built from them too. Keep to what RE2 understands.
 */
export interface SiteTrackers {
  /**
   * What the settings show: the pages this applies to, for a person to read. Not a pattern as in
   * the user's own rules: those don't accept `amazon.*`, and `facebook.com` there means every
   * subdomain.
   */
  shown: readonly string[];
  /** Matches the whole hostname. */
  host: string;
  /** Matches the whole path. When absent, any path will do. */
  path?: string;
  /** In the site's own spelling: `cleanUrl` ignores case, but the browser's rules don't. */
  params: readonly string[];
  /** A last part of the path that starts like this is removed. */
  lastPart?: string;
}

const TLD = '(?:com?\\.[a-z]{2}|[a-z]{2,3})';
/** The site with any subdomain. */
const site = (name: string): string => `(?:[^/?#]*\\.)?${name}`;
/**
 * Only the public site. Names such as `ref` and `tag` mean something else on
 * `console.aws.amazon.com` or `developers.facebook.com`.
 */
const front = (name: string, sub = 'www|m'): string => `(?:(?:${sub})\\.)?${name}`;

export const SITE_TRACKERS: readonly SiteTrackers[] = [
  {
    shown: ['youtube.com', 'youtu.be'],
    host: site('(?:youtube\\.com|youtu\\.be)'),
    params: [
      'si',
      'feature',
      'pp',
      'ab_channel',
      'embeds_referring_euri',
      'embeds_referring_origin',
      'source_ve_path',
    ],
  },
  { shown: ['open.spotify.com'], host: site('open\\.spotify\\.com'), params: ['si', 'nd', 'dlsi', 'pi'] },
  {
    shown: ['amazon.*'],
    host: front(`amazon\\.${TLD}`),
    params: [
      'ref',
      'ref_',
      'pd_rd_*',
      'pf_rd_*',
      'qid',
      'sr',
      'sprefix',
      'crid',
      'dib',
      'dib_tag',
      '_encoding',
      'content-id',
      'linkCode',
      'linkId',
      'tag',
      'ascsubtag',
      'creative',
      'creativeASIN',
      'camp',
      'social_share',
      'starsLeft',
      'skipTwisterOG',
      'cv_ct_*',
      'spla',
      'aaxitk',
    ],
    lastPart: 'ref=',
  },
  {
    shown: ['ebay.*'],
    host: front(`ebay\\.${TLD}`),
    params: [
      '_trkparms',
      '_trksid',
      'mkevt',
      'mkcid',
      'mkrid',
      'campid',
      'toolid',
      'customid',
      'amdata',
      'ssspo',
      'sssrc',
      'ssuid',
    ],
  },
  {
    shown: ['aliexpress.com', 'aliexpress.us'],
    host: site('aliexpress\\.(?:com|us)'),
    params: [
      'spm',
      'scm',
      'pvid',
      'algo_pvid',
      'algo_expid',
      'aff_*',
      'gps-id',
      'pdp_npi',
      'btsid',
      'ws_ab_test',
      'curPageLogUid',
      'utparam-url',
      'srcSns',
      'spreadType',
      'bizType',
      'social_params',
    ],
  },
  {
    shown: ['etsy.com'],
    host: front('etsy\\.com'),
    params: [
      'click_key',
      'click_sum',
      'ref',
      'ga_*',
      'organic_search_click',
      'frs',
      'content_source',
      'logging_key',
    ],
  },
  {
    shown: ['x.com/*/status/*', 'twitter.com/*/status/*'],
    host: site('(?:x|twitter)\\.com'),
    path: '/[^?#]*/status/[^?#]*',
    params: ['s', 't', 'ref_src', 'ref_url'],
  },
  {
    shown: ['facebook.com'],
    host: front('facebook\\.com', 'www|m|web|mbasic'),
    params: [
      '__cft__*',
      '__tn__',
      '__xts__*',
      '__eep__',
      'ref',
      'refsrc',
      'hc_ref',
      'fref',
      'notif_id',
      'notif_t',
      'rdid',
      'share_url',
      'comment_tracking',
      'acontext',
      'eav',
      'paipv',
      '_rdr',
      '_rdc',
    ],
  },
  {
    shown: ['linkedin.com'],
    host: front('linkedin\\.com', 'www|m|[a-z]{2}'),
    params: [
      'trk',
      'trackingId',
      'refId',
      'lipi',
      'lici',
      'midToken',
      'midSig',
      'trkEmail',
      'ebp',
      'rcm',
      'originalSubdomain',
    ],
  },
  {
    shown: ['reddit.com'],
    host: front('reddit\\.com', 'www|old|new|np|sh'),
    params: [
      'share_id',
      'rdt',
      'ref',
      'ref_source',
      'ref_campaign',
      'correlation_id',
      'post_fullname',
      'post_index',
      '$deep_link',
      '$3p',
    ],
  },
  {
    shown: ['tiktok.com'],
    host: site('tiktok\\.com'),
    params: [
      '_r',
      '_t',
      'is_from_webapp',
      'sender_device',
      'web_id',
      'share_app_id',
      'share_link_id',
      'u_code',
    ],
  },
  { shown: ['medium.com'], host: site('medium\\.com'), params: ['source'] },
  { shown: ['nytimes.com'], host: site('nytimes\\.com'), params: ['smid', 'smtyp'] },
  { shown: ['imdb.com'], host: site('imdb\\.com'), params: ['ref_', 'pf_rd_*'] },
  { shown: ['netflix.com'], host: site('netflix\\.com'), params: ['trackId', 'tctx'] },
  {
    shown: ['bilibili.com'],
    host: site('bilibili\\.com'),
    params: ['spm_id_from', 'vd_source', 'from_source', 'from_spmid'],
  },
  { shown: ['store.steampowered.com'], host: site('store\\.steampowered\\.com'), params: ['snr'] },
  {
    shown: ['github.com'],
    host: site('github\\.com'),
    params: ['notification_referrer_id', 'email_source', 'email_token'],
  },
  {
    shown: ['google.*/search'],
    host: site(`google\\.${TLD}`),
    path: '/search',
    params: [
      'ved',
      'ei',
      'sxsrf',
      'sca_esv',
      'sca_upv',
      'gs_lcp',
      'gs_lcrp',
      'gs_lp',
      'sclient',
      'aqs',
      'sourceid',
      'oq',
      'uact',
      'biw',
      'bih',
      'dpr',
      'rlz',
      'iflsig',
      'source',
      'cshid',
      'pcampaignid',
    ],
  },
  {
    shown: ['bing.com/search'],
    host: site('bing\\.com'),
    path: '/search',
    params: [
      'FORM',
      'qs',
      'sk',
      'sc',
      'sp',
      'cvid',
      'ghsh',
      'ghacc',
      'ghpl',
      'pq',
      'lq',
      'toWww',
      'redig',
      'gs_lcrp',
    ],
  },
];
