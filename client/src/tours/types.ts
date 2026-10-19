export type TourPermission =
  | 'sales'
  | 'contacts'
  | 'inventory'
  | 'pos'
  | 'reports'
  | 'settings';

export type TourStep = {
  id: string;
  target: string;
  title: string;
  body: string;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  route?: string;
  beforeShow?: 'open-sidebar' | 'open-contact-form';
  requires?: TourPermission;
  requiresWrite?: TourPermission;
  requiresRole?: 'admin';
};

export type TourDefinition = {
  id: string;
  title: string;
  summary: string;
  route?: string;
  requires?: TourPermission;
  steps: TourStep[];
};
