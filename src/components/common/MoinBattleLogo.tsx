import React, { useState } from 'react';

interface MoinBattleLogoProps {
  logoUrl?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<MoinBattleLogoProps['size']>, string> = {
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-10 h-10 rounded-xl',
  lg: 'w-12 h-12 rounded-xl',
  xl: 'w-16 h-16 rounded-2xl',
};

export const DEFAULT_MOIN_BATTLE_LOGO =
  '/assets/aistudio/WhatsApp_Image_2026-10-30_at_6.28.01_PM_254afa84.jpeg';

export const MoinBattleLogo: React.FC<MoinBattleLogoProps> = ({
  logoUrl,
  size = 'md',
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const customLogo = logoUrl?.trim();
  const useCustomLogo =
    !imgError &&
    Boolean(customLogo) &&
    customLogo !== '/moin-battle-logo.svg';
  const resolvedSrc = useCustomLogo ? customLogo! : DEFAULT_MOIN_BATTLE_LOGO;

  return (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 overflow-hidden bg-black border border-amber-400/35 shadow-lg shadow-amber-500/15 ${SIZE_CLASSES[size]} ${className}`}
    >
      <img
        src={resolvedSrc}
        alt="MOIN BATTLE Official Logo"
        onError={() => setImgError(true)}
        className="w-full h-full object-cover select-none"
      />
    </div>
  );
};
