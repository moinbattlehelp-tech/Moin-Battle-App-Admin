import React, { useRef, useState } from 'react';
import { Check, Image as ImageIcon, Upload, X } from 'lucide-react';

export type ContentLogoCategory = 'social' | 'support' | 'legal';

export interface ContentLogoOption {
  key: string;
  label: string;
  shortLabel: string;
  aliases: string[];
  platformOrAction?: string;
  badgeClass: string;
  renderSvg: (className: string) => React.ReactNode;
}

// ============================================================================
// AUTHENTIC VECTOR LOGOS (Brand, Support & Legal Badges)
// ============================================================================

const YouTubeSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814Z"
      fill="#FF0000"
    />
    <path d="M9.545 15.568V8.432L15.818 12l-6.273 3.568Z" fill="#FFFFFF" />
  </svg>
);

const InstagramSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="ig_grad_moin" x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FD5949" />
        <stop offset="45%" stopColor="#D6249F" />
        <stop offset="100%" stopColor="#285AEB" />
      </linearGradient>
    </defs>
    <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="url(#ig_grad_moin)" />
    <rect x="5.5" y="5.5" width="13" height="13" rx="3.8" stroke="#FFFFFF" strokeWidth="1.8" />
    <circle cx="12" cy="12" r="3.1" stroke="#FFFFFF" strokeWidth="1.8" />
    <circle cx="16.2" cy="7.8" r="1.1" fill="#FFFFFF" />
  </svg>
);

const TelegramSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#229ED9" />
    <path
      d="M17.3 7.5 15.4 16.5c-.14.64-.52.8-1.05.5l-2.9-2.14-1.4 1.35c-.16.15-.29.29-.59.29l.21-2.96 5.38-4.86c.23-.21-.05-.33-.36-.12l-6.65 4.19-2.86-.9c-.62-.19-.63-.62.13-.92l11.18-4.31c.52-.19.97.12.81.88Z"
      fill="#FFFFFF"
    />
  </svg>
);

const WhatsAppSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#25D366" />
    <path
      d="M17.2 14.8c-.28-.14-1.66-.82-1.92-.91-.26-.1-.45-.14-.64.14-.19.28-.73.91-.9 1.1-.16.19-.33.21-.61.07-.28-.14-1.19-.44-2.27-1.4-.84-.75-1.41-1.67-1.58-1.95-.16-.28-.02-.43.12-.57.13-.13.28-.33.42-.49.14-.16.19-.28.28-.47.09-.19.05-.35-.02-.49-.07-.14-.64-1.54-.88-2.11-.23-.56-.47-.48-.64-.49h-.55c-.19 0-.49.07-.75.35-.26.28-.98.96-.98 2.34s1.01 2.72 1.15 2.91c.14.19 1.98 3.03 4.81 4.25.67.29 1.2.46 1.61.59.68.22 1.29.19 1.78.11.54-.08 1.66-.68 1.9-1.33.23-.66.23-1.22.16-1.34-.07-.12-.26-.19-.54-.33Z"
      fill="#FFFFFF"
    />
  </svg>
);

const DiscordSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <rect x="1" y="1" width="22" height="22" rx="6" fill="#5865F2" />
    <path
      d="M16.94 7.77a12.3 12.3 0 0 0-3.03-.94l-.15.3c-.98-.15-2.02-.15-3.01 0l-.15-.3a12.2 12.2 0 0 0-3.03.94C5.65 10.64 5.13 13.44 5.39 16.2a12.4 12.4 0 0 0 3.71 1.88l.45-.73c-.64-.24-1.24-.54-1.8-.91l.43-.34c1.69.79 3.63 1.19 5.57.79.77-.15 1.51-.42 2.21-.79l.43.34c-.56.37-1.16.67-1.8.91l.45.73a12.3 12.3 0 0 0 3.72-1.88c.31-3.2-.53-5.98-2.22-8.43ZM9.9 14.5c-.72 0-1.32-.66-1.32-1.48 0-.81.58-1.48 1.32-1.48.74 0 1.33.67 1.32 1.48 0 .82-.58 1.48-1.32 1.48Zm4.2 0c-.72 0-1.32-.66-1.32-1.48 0-.81.58-1.48 1.32-1.48.74 0 1.33.67 1.32 1.48 0 .82-.58 1.48-1.32 1.48Z"
      fill="#FFFFFF"
    />
  </svg>
);

const FacebookSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#1877F2" />
    <path
      d="M15.1 12.8l.45-2.9h-2.8V8.02c0-.79.39-1.56 1.64-1.56h1.27V4s-1.15-.2-2.25-.2c-2.3 0-3.8 1.39-3.8 3.91V9.9H7.05v2.9h2.56V20h3.14v-7.2h2.35Z"
      fill="#FFFFFF"
    />
  </svg>
);

const TwitterXSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <rect x="1" y="1" width="22" height="22" rx="6" fill="#111827" stroke="#475569" strokeWidth="1.2" />
    <path
      d="M15.97 6h2.2l-4.8 5.49L19 18.5h-4.42l-3.46-4.53-3.96 4.53H4.96l5.13-5.87L4.7 6h4.53l3.13 4.14L15.97 6Zm-.77 11.24h1.22L8.55 7.2H7.24l7.96 10.04Z"
      fill="#FFFFFF"
    />
  </svg>
);

const GlobeSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="10.5" fill="#6366F1" fillOpacity="0.18" stroke="#818CF8" strokeWidth="1.6" />
    <ellipse cx="12" cy="12" rx="4.8" ry="10.2" stroke="#A5B4FC" strokeWidth="1.5" />
    <path d="M2.2 12h19.6M4.2 7.5h15.6M4.2 16.5h15.6" stroke="#A5B4FC" strokeWidth="1.4" />
  </svg>
);

const EmailSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <rect x="1.5" y="3.5" width="21" height="17" rx="3.5" fill="#EA4335" />
    <path d="M3.5 5.5 12 12.2l8.5-6.7" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M3.5 18.5 9.2 13M20.5 18.5 14.8 13" stroke="#FEE2E2" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);

const SupportTicketSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M3 7.5A2.5 2.5 0 0 1 5.5 5h13A2.5 2.5 0 0 1 21 7.5v2.2a2.3 2.3 0 0 0 0 4.6v2.2a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-2.2a2.3 2.3 0 0 0 0-4.6V7.5Z"
      fill="#8B5CF6"
    />
    <path d="M9.5 6.5v11" stroke="#DDD6FE" strokeWidth="1.6" strokeDasharray="2.2 2.2" />
    <path d="M12.5 10h5M12.5 13.5h3.5" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

const LiveChatHeadsetSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#10B981" />
    <path
      d="M6.5 12.5v-1a5.5 5.5 0 1 1 11 0v1"
      stroke="#FFFFFF"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <rect x="5" y="11.5" width="3" height="5" rx="1.4" fill="#FFFFFF" />
    <rect x="16" y="11.5" width="3" height="5" rx="1.4" fill="#FFFFFF" />
    <path d="M17.5 16.5c0 1.4-1.3 2.2-3.5 2.2h-1.5" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
);

const PhoneHelplineSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#0EA5E9" />
    <path
      d="M8.8 6.5c.35 0 .67.21.82.53l.96 2.13a.9.9 0 0 1-.2 1.02l-1.1 1.05a9.3 9.3 0 0 0 3.49 3.49l1.05-1.1a.9.9 0 0 1 1.02-.2l2.13.96c.32.15.53.47.53.82v1.65a1.15 1.15 0 0 1-1.22 1.15C10.1 17.6 6.4 13.9 6 7.72A1.15 1.15 0 0 1 7.15 6.5H8.8Z"
      fill="#FFFFFF"
    />
  </svg>
);

const RefundLogoSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#10B981" />
    <path
      d="M7.2 9.4A5.8 5.8 0 1 1 6.7 14.3"
      stroke="#FFFFFF"
      strokeWidth="2"
      strokeLinecap="round"
    />
    <path d="M5.5 6.8v3.3h3.3" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <text
      x="12.2"
      y="15.2"
      textAnchor="middle"
      fill="#FFFFFF"
      fontSize="8.5"
      fontWeight="800"
      fontFamily="ui-sans-serif, system-ui, sans-serif"
    >
      ₹
    </text>
  </svg>
);

const Age18PlusSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="10.8" fill="#DC2626" stroke="#FCA5A5" strokeWidth="1.4" />
    <circle cx="12" cy="12" r="8.6" stroke="#FFFFFF" strokeWidth="1" strokeOpacity="0.45" />
    <text
      x="12"
      y="15.2"
      textAnchor="middle"
      fill="#FFFFFF"
      fontSize="9.2"
      fontWeight="900"
      letterSpacing="-0.4"
      fontFamily="ui-sans-serif, system-ui, sans-serif"
    >
      18+
    </text>
  </svg>
);

const FairPlayShieldSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <path
      d="M12 2.2 4 5.4v5.7c0 5.1 3.4 9.5 8 10.9 4.6-1.4 8-5.8 8-10.9V5.4L12 2.2Z"
      fill="#2563EB"
    />
    <path d="m8.6 12.2 2.3 2.3 4.7-4.8" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const TermsDocSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <rect x="4" y="2.5" width="16" height="19" rx="3" fill="#F59E0B" />
    <path d="M8 8h8M8 11.8h8M8 15.6h5" stroke="#111827" strokeWidth="1.9" strokeLinecap="round" />
  </svg>
);

const PrivacyLockSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#0D9488" />
    <rect x="7" y="11" width="10" height="7" rx="2" fill="#FFFFFF" />
    <path d="M9 11V8.8a3 3 0 0 1 6 0V11" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
    <circle cx="12" cy="14.5" r="1.1" fill="#0D9488" />
  </svg>
);

const LegalScaleSvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#B45309" />
    <path d="M12 6v12M8.5 18h7M6.5 8.5h11" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M7.5 8.5 5.8 13h3.4l-1.7-4.5Zm9 0L14.8 13h3.4l-1.7-4.5Z" fill="#FDE68A" />
  </svg>
);

const RulesTrophySvg = (className: string) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
    <circle cx="12" cy="12" r="11" fill="#7C3AED" />
    <path
      d="M8.5 6.5h7v4a3.5 3.5 0 1 1-7 0v-4Z"
      fill="#FFFFFF"
    />
    <path d="M8.5 8H6.5a1.5 1.5 0 0 0 0 3h2M15.5 8h2a1.5 1.5 0 0 1 0 3h-2M12 14v3M9.5 17.5h5" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
  </svg>
);

// ============================================================================
// CATEGORY LOGO CATALOGS
// ============================================================================

export const SOCIAL_LOGO_OPTIONS: ContentLogoOption[] = [
  {
    key: 'youtube',
    label: 'YouTube Channel',
    shortLabel: 'YouTube',
    aliases: ['youtube', 'video', 'yt'],
    platformOrAction: 'youtube',
    badgeClass: 'bg-red-500/15 border-red-500/30',
    renderSvg: YouTubeSvg
  },
  {
    key: 'instagram',
    label: 'Instagram Profile',
    shortLabel: 'Instagram',
    aliases: ['instagram', 'camera', 'ig'],
    platformOrAction: 'instagram',
    badgeClass: 'bg-pink-500/15 border-pink-500/30',
    renderSvg: InstagramSvg
  },
  {
    key: 'telegram',
    label: 'Telegram Channel',
    shortLabel: 'Telegram',
    aliases: ['telegram', 'send', 'tg'],
    platformOrAction: 'telegram',
    badgeClass: 'bg-sky-500/15 border-sky-500/30',
    renderSvg: TelegramSvg
  },
  {
    key: 'whatsapp',
    label: 'WhatsApp Channel',
    shortLabel: 'WhatsApp',
    aliases: ['whatsapp', 'message-circle', 'wa'],
    platformOrAction: 'whatsapp',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/30',
    renderSvg: WhatsAppSvg
  },
  {
    key: 'discord',
    label: 'Discord Server',
    shortLabel: 'Discord',
    aliases: ['discord', 'users'],
    platformOrAction: 'discord',
    badgeClass: 'bg-indigo-500/15 border-indigo-500/30',
    renderSvg: DiscordSvg
  },
  {
    key: 'facebook',
    label: 'Facebook Page',
    shortLabel: 'Facebook',
    aliases: ['facebook', 'fb'],
    platformOrAction: 'facebook',
    badgeClass: 'bg-blue-500/15 border-blue-500/30',
    renderSvg: FacebookSvg
  },
  {
    key: 'twitter',
    label: 'X / Twitter',
    shortLabel: 'X / Twitter',
    aliases: ['twitter', 'x'],
    platformOrAction: 'twitter',
    badgeClass: 'bg-slate-700/40 border-slate-600/60',
    renderSvg: TwitterXSvg
  },
  {
    key: 'globe',
    label: 'Website / Custom',
    shortLabel: 'Website',
    aliases: ['globe', 'custom', 'link', 'website'],
    platformOrAction: 'custom',
    badgeClass: 'bg-violet-500/15 border-violet-500/30',
    renderSvg: GlobeSvg
  }
];

export const SUPPORT_LOGO_OPTIONS: ContentLogoOption[] = [
  {
    key: 'whatsapp',
    label: 'WhatsApp Support',
    shortLabel: 'WhatsApp',
    aliases: ['whatsapp', 'message-circle', 'wa'],
    platformOrAction: 'whatsapp',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/30',
    renderSvg: WhatsAppSvg
  },
  {
    key: 'email',
    label: 'Official Email',
    shortLabel: 'Email',
    aliases: ['email', 'mail', 'gmail'],
    platformOrAction: 'email',
    badgeClass: 'bg-red-500/15 border-red-500/30',
    renderSvg: EmailSvg
  },
  {
    key: 'ticket',
    label: 'Support Ticket',
    shortLabel: 'Support Ticket',
    aliases: ['ticket', 'support_ticket'],
    platformOrAction: 'ticket',
    badgeClass: 'bg-violet-500/15 border-violet-500/30',
    renderSvg: SupportTicketSvg
  },
  {
    key: 'headset',
    label: '24/7 Live Chat',
    shortLabel: 'Live Chat',
    aliases: ['headset', 'chat', 'live_chat', 'headphones'],
    platformOrAction: 'chat',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/30',
    renderSvg: LiveChatHeadsetSvg
  },
  {
    key: 'phone',
    label: 'Phone Helpline',
    shortLabel: 'Call Desk',
    aliases: ['phone', 'call'],
    platformOrAction: 'url',
    badgeClass: 'bg-sky-500/15 border-sky-500/30',
    renderSvg: PhoneHelplineSvg
  },
  {
    key: 'telegram',
    label: 'Telegram Help',
    shortLabel: 'Telegram',
    aliases: ['telegram', 'send'],
    platformOrAction: 'url',
    badgeClass: 'bg-sky-500/15 border-sky-500/30',
    renderSvg: TelegramSvg
  },
  {
    key: 'instagram',
    label: 'Instagram DM',
    shortLabel: 'Instagram',
    aliases: ['instagram', 'camera'],
    platformOrAction: 'url',
    badgeClass: 'bg-pink-500/15 border-pink-500/30',
    renderSvg: InstagramSvg
  },
  {
    key: 'globe',
    label: 'Helpdesk URL',
    shortLabel: 'Help Center',
    aliases: ['globe', 'url', 'helpdesk', 'internal'],
    platformOrAction: 'url',
    badgeClass: 'bg-indigo-500/15 border-indigo-500/30',
    renderSvg: GlobeSvg
  }
];

export const LEGAL_LOGO_OPTIONS: ContentLogoOption[] = [
  {
    key: 'refund',
    label: 'Refund Policy',
    shortLabel: 'Refund Logo',
    aliases: ['refund', 'refresh-ccw', 'refresh', 'pol_refund'],
    badgeClass: 'bg-emerald-500/15 border-emerald-500/30',
    renderSvg: RefundLogoSvg
  },
  {
    key: '18_plus',
    label: '18+ Responsible Gaming',
    shortLabel: '18+ Logo',
    aliases: ['18_plus', '18+', 'alert-triangle', 'responsible_gaming', 'pol_responsible_gaming'],
    badgeClass: 'bg-red-500/15 border-red-500/30',
    renderSvg: Age18PlusSvg
  },
  {
    key: 'fair_play',
    label: 'Fair Play & Anti-Cheat',
    shortLabel: 'Fair Play',
    aliases: ['fair_play', 'shield-alert', 'shield', 'pol_fair_play'],
    badgeClass: 'bg-blue-500/15 border-blue-500/30',
    renderSvg: FairPlayShieldSvg
  },
  {
    key: 'terms',
    label: 'Terms & Conditions',
    shortLabel: 'Terms',
    aliases: ['terms', 'file-text', 'pol_terms'],
    badgeClass: 'bg-amber-500/15 border-amber-500/30',
    renderSvg: TermsDocSvg
  },
  {
    key: 'privacy',
    label: 'Privacy Policy',
    shortLabel: 'Privacy',
    aliases: ['privacy', 'lock', 'pol_privacy'],
    badgeClass: 'bg-teal-500/15 border-teal-500/30',
    renderSvg: PrivacyLockSvg
  },
  {
    key: 'legal_scale',
    label: 'Legal & Compliance',
    shortLabel: 'Legal Scale',
    aliases: ['legal_scale', 'scale', 'law'],
    badgeClass: 'bg-amber-600/15 border-amber-500/30',
    renderSvg: LegalScaleSvg
  },
  {
    key: 'contact_desk',
    label: 'Contact & Grievance Desk',
    shortLabel: 'Contact Desk',
    aliases: ['contact_desk', 'phone', 'pol_contact_desk'],
    badgeClass: 'bg-sky-500/15 border-sky-500/30',
    renderSvg: PhoneHelplineSvg
  },
  {
    key: 'rules',
    label: 'Tournament Rules',
    shortLabel: 'Match Rules',
    aliases: ['rules', 'trophy', 'book'],
    badgeClass: 'bg-purple-500/15 border-purple-500/30',
    renderSvg: RulesTrophySvg
  }
];

export function getLogoOptionsForCategory(category: ContentLogoCategory): ContentLogoOption[] {
  if (category === 'social') return SOCIAL_LOGO_OPTIONS;
  if (category === 'support') return SUPPORT_LOGO_OPTIONS;
  return LEGAL_LOGO_OPTIONS;
}

export function resolveLogoOption(
  category: ContentLogoCategory,
  icon?: string,
  fallbackKey?: string
): ContentLogoOption {
  const options = getLogoOptionsForCategory(category);
  const candidates = [icon, fallbackKey]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());

  for (const candidate of candidates) {
    const exact = options.find(
      (opt) => opt.key.toLowerCase() === candidate || opt.aliases.includes(candidate)
    );
    if (exact) return exact;
  }

  // Fuzzy keyword matching for legacy policy titles/IDs
  for (const candidate of candidates) {
    if (category === 'legal') {
      if (candidate.includes('18') || candidate.includes('age') || candidate.includes('responsible')) {
        return options.find((o) => o.key === '18_plus') || options[0];
      }
      if (candidate.includes('refund') || candidate.includes('cancel')) {
        return options.find((o) => o.key === 'refund') || options[0];
      }
      if (candidate.includes('privacy')) {
        return options.find((o) => o.key === 'privacy') || options[0];
      }
      if (candidate.includes('fair') || candidate.includes('cheat')) {
        return options.find((o) => o.key === 'fair_play') || options[0];
      }
      if (candidate.includes('contact') || candidate.includes('desk')) {
        return options.find((o) => o.key === 'contact_desk') || options[0];
      }
      if (candidate.includes('term')) {
        return options.find((o) => o.key === 'terms') || options[0];
      }
    }
  }

  return options[0];
}

// ============================================================================
// LOGO BADGE DISPLAY COMPONENT (Cards, Simulator, Preview)
// ============================================================================

interface ContentLogoBadgeProps {
  category: ContentLogoCategory;
  icon?: string;
  logoUrl?: string;
  fallbackKey?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const ContentLogoBadge: React.FC<ContentLogoBadgeProps> = ({
  category,
  icon,
  logoUrl,
  fallbackKey,
  size = 'md',
  className = ''
}) => {
  const [imgBroken, setImgBroken] = useState(false);
  const resolved = resolveLogoOption(category, icon, fallbackKey);

  const boxSizes =
    size === 'sm'
      ? 'w-9 h-9 p-1.5 rounded-xl'
      : size === 'lg'
        ? 'w-12 h-12 p-2 rounded-2xl'
        : 'w-10 h-10 p-2 rounded-xl';

  const svgSizes =
    size === 'sm' ? 'w-5 h-5' : size === 'lg' ? 'w-7 h-7' : 'w-6 h-6';

  const cleanLogoUrl = (logoUrl || '').trim();
  const showCustomImg = cleanLogoUrl.length > 0 && !imgBroken;

  return (
    <span
      className={`inline-flex items-center justify-center border shrink-0 overflow-hidden ${boxSizes} ${resolved.badgeClass} ${className}`}
      title={resolved.label}
    >
      {showCustomImg ? (
        <img
          src={cleanLogoUrl}
          alt={resolved.label}
          referrerPolicy="no-referrer"
          onError={() => setImgBroken(true)}
          className="w-full h-full object-contain rounded-md"
        />
      ) : (
        resolved.renderSvg(svgSizes)
      )}
    </span>
  );
};

// ============================================================================
// CLIENT-SIDE LOGO IMAGE COMPRESSION (small crisp icon <= 160x160)
// ============================================================================

async function compressLogoFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 160;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(32, Math.round(img.width * scale));
        const height = Math.max(32, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas not supported.'));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png');
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// INTERACTIVE LOGO PICKER FOR MODALS
// ============================================================================

interface ContentLogoPickerProps {
  category: ContentLogoCategory;
  selectedIcon?: string;
  logoUrl?: string;
  fallbackKey?: string;
  accent?: 'purple' | 'emerald' | 'amber';
  onSelectIcon: (option: ContentLogoOption) => void;
  onChangeLogoUrl: (url: string) => void;
}

export const ContentLogoPicker: React.FC<ContentLogoPickerProps> = ({
  category,
  selectedIcon,
  logoUrl,
  fallbackKey,
  accent = 'purple',
  onSelectIcon,
  onChangeLogoUrl
}) => {
  const options = getLogoOptionsForCategory(category);
  const activeOption = resolveLogoOption(category, selectedIcon, fallbackKey);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [showCustomUrl, setShowCustomUrl] = useState(Boolean(logoUrl && logoUrl.trim().length > 0));
  const [uploadError, setUploadError] = useState<string | null>(null);

  const activeRingClass =
    accent === 'emerald'
      ? 'border-emerald-400 bg-emerald-500/15 ring-1 ring-emerald-400/50'
      : accent === 'amber'
        ? 'border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/50'
        : 'border-purple-400 bg-purple-500/15 ring-1 ring-purple-400/50';

  const checkBadgeClass =
    accent === 'emerald'
      ? 'bg-emerald-500 text-black'
      : accent === 'amber'
        ? 'bg-amber-400 text-black'
        : 'bg-purple-500 text-white';

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError(null);
    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    if (!allowedTypes.has(file.type.toLowerCase())) {
      setUploadError('Please select a PNG, JPG, WebP, or GIF image (SVG uploads are disabled for security).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Logo image must be smaller than 5 MB.');
      return;
    }
    try {
      const compressed = await compressLogoFileToDataUrl(file);
      onChangeLogoUrl(compressed);
      setShowCustomUrl(true);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Logo upload failed.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2.5 p-3.5 rounded-xl bg-[#090c13] border border-slate-800">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <ContentLogoBadge
            category={category}
            icon={activeOption.key}
            logoUrl={logoUrl}
            size="sm"
          />
          <div>
            <div className="text-[11px] font-bold text-white">
              Select Logo / Icon
            </div>
            <div className="text-[10px] text-slate-400">
              Active: <span className="text-slate-200 font-semibold">{logoUrl?.trim() ? 'Custom Uploaded Logo' : activeOption.label}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowCustomUrl((prev) => !prev)}
          className="px-2.5 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 text-slate-300 text-[10px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0"
        >
          <ImageIcon className="w-3 h-3" />
          <span>{showCustomUrl ? 'Hide Custom Logo' : 'Custom Logo'}</span>
        </button>
      </div>

      {/* Built-in Logo Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {options.map((opt) => {
          const isSelected = !logoUrl?.trim() && activeOption.key === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => {
                onChangeLogoUrl('');
                onSelectIcon(opt);
              }}
              className={`relative p-2 rounded-xl border text-left transition-all flex items-center gap-2 cursor-pointer ${
                isSelected
                  ? activeRingClass
                  : 'border-slate-800 bg-[#0f131c] hover:border-slate-600 hover:bg-slate-800/60'
              }`}
            >
              <span className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${opt.badgeClass}`}>
                {opt.renderSvg('w-4 h-4')}
              </span>
              <span className="text-[11px] font-semibold text-slate-200 truncate">
                {opt.shortLabel}
              </span>
              {isSelected && (
                <span className={`absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full flex items-center justify-center shadow ${checkBadgeClass}`}>
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Optional Custom Logo Upload / URL */}
      {showCustomUrl && (
        <div className="pt-2.5 border-t border-slate-800/80 space-y-2">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={logoUrl || ''}
              onChange={(e) => onChangeLogoUrl(e.target.value)}
              placeholder="Paste custom logo image URL or upload PNG/JPG..."
              className="flex-1 px-3 py-1.5 bg-[#0f131c] border border-slate-800 rounded-lg text-white font-mono text-[11px] focus:outline-none focus:border-slate-600"
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>Upload</span>
              </button>
              {logoUrl?.trim() && (
                <button
                  type="button"
                  onClick={() => onChangeLogoUrl('')}
                  className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 cursor-pointer"
                  title="Clear Custom Logo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          {uploadError && (
            <div className="text-[10px] text-red-400">{uploadError}</div>
          )}
        </div>
      )}
    </div>
  );
};
