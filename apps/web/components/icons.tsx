import home from 'actix-icons/icon/house';
import search from 'actix-icons/icon/search';
import calendar from 'actix-icons/icon/calendar-days';
import gift from 'actix-icons/icon/gift';
import user from 'actix-icons/icon/user-round';
import arrow from 'actix-icons/icon/arrow-up-right';
import right from 'actix-icons/icon/arrow-right';
import chevron from 'actix-icons/icon/chevron-down';
import pin from 'actix-icons/icon/map-pin';
import star from 'actix-icons/icon/star';
import clock from 'actix-icons/icon/clock';
import scissors from 'actix-icons/icon/scissors';
import check from 'actix-icons/icon/check';
import close from 'actix-icons/icon/x';
import sun from 'actix-icons/icon/sun';
import moon from 'actix-icons/icon/moon';
import globe from 'actix-icons/icon/languages';
import heart from 'actix-icons/icon/heart';
import lock from 'actix-icons/icon/lock-keyhole';
import shield from 'actix-icons/icon/shield-check';
import qr from 'actix-icons/icon/qr-code';
import copy from 'actix-icons/icon/copy';
import users from 'actix-icons/icon/users-round';
import logout from 'actix-icons/icon/log-out';
import sparkles from 'actix-icons/icon/sparkles';
import filter from 'actix-icons/icon/sliders-horizontal';
import bell from 'actix-icons/icon/bell';
import scan from 'actix-icons/icon/scan-line';
import card from 'actix-icons/icon/credit-card';
import upload from 'actix-icons/icon/upload';
import receipt from 'actix-icons/icon/receipt';
const icons = {
  home,
  search,
  calendar,
  gift,
  user,
  arrow,
  right,
  chevron,
  pin,
  star,
  clock,
  scissors,
  check,
  close,
  sun,
  moon,
  globe,
  heart,
  lock,
  shield,
  qr,
  copy,
  users,
  logout,
  sparkles,
  filter,
  bell,
  scan,
  card,
  upload,
  receipt,
};
export type IconName = keyof typeof icons;
export function Icon({
  name,
  size = 20,
  className = '',
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`icon ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: icons[name] }}
    />
  );
}
