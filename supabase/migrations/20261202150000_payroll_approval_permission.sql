alter table public.elitext_member_permissions drop constraint if exists elitext_member_permissions_permission_check;
alter table public.elitext_member_permissions add constraint elitext_member_permissions_permission_check check(permission in (
 'orders.view_all','orders.assign','orders.update_stage','finance.view','finance.manage','hr.view','hr.manage',
 'accounting.view','accounting.post','accounting.manage','payroll.view','payroll.prepare','payroll.approve','payroll.approve_l1','payroll.pay','payroll.config'
));
