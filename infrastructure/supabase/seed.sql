-- AgentDesk Seed Data for NAYAN's Project Retail (idempotent)

insert into public.orders (order_id, customer_name, status, eta, item, carrier, tracking_number, total_cents, ordered_at)
values
  ('ORD-001', 'Alex Morgan', 'Shipped', 'Tomorrow by 8:00 PM', 'MacBook Pro 14"', 'UPS', '1Z999AA10123456784', 199900, '2026-12-18'),
  ('ORD-002', 'Priya Nair', 'Processing', '3 business days', 'iPhone 16 Pro', 'FedEx', 'Pending label creation', 109900, '2026-12-20'),
  ('ORD-003', 'Daniel Kim', 'Delivered', 'Delivered Dec 19', 'AirPods Pro (2nd Gen)', 'USPS', '9400111899223344556677', 24900, '2026-12-15'),
  ('ORD-004', 'John Carter', 'Delayed', 'Expected in 2 days (weather delay)', 'LG 34" UltraWide Monitor', 'UPS', '1Z999AA10987654321', 64900, '2026-12-14'),
  ('ORD-005', 'Sofia Alvarez', 'Cancelled', 'N/A — Refund issued', 'Sony WH-1000XM5 Headphones', 'N/A', 'N/A', 34900, '2026-12-16'),
  ('ORD-006', 'Marcus Chen', 'Shipped', '2 business days', 'iPad Air M2 11"', 'FedEx', '784512369852', 59900, '2026-12-18'),
  ('ORD-007', 'Hannah Patel', 'Delivered', 'Delivered Dec 17', 'Dyson V15 Detect Vacuum', 'UPS', '1Z999AA10456123789', 74900, '2026-12-11'),
  ('ORD-008', 'Liam O''Connor', 'Returned', 'Refund processed Dec 20', 'Keychron Q1 Pro Keyboard', 'USPS', '9400111899223399881122', 21900, '2026-12-08'),
  ('ORD-009', 'Mei Lin', 'Processing', '4 business days', 'Bose QuietComfort Ultra Earbuds', 'UPS', 'Pending label creation', 29900, '2026-12-21'),
  ('ORD-010', 'Ethan Brooks', 'Shipped', 'Tomorrow by 5:00 PM', 'Nintendo Switch OLED', 'FedEx', '784598741236', 34900, '2026-12-17'),
  ('ORD-011', 'Aisha Rahman', 'Delivered', 'Delivered Dec 16', 'Kindle Paperwhite Signature', 'USPS', '9400111899223300112233', 19900, '2026-12-12'),
  ('ORD-012', 'Noah Bennett', 'Delayed', 'Expected in 3 days (hub backlog)', 'Samsung 27" Odyssey G7 Monitor', 'FedEx', '784500112233', 54900, '2026-12-13'),
  ('ORD-013', 'Chloe Nguyen', 'Shipped', '3 business days', 'Apple Watch Series 10', 'UPS', '1Z999AA10777888999', 42900, '2026-12-19'),
  ('ORD-014', 'Omar Hassan', 'Delivered', 'Delivered Dec 14', 'Anker 737 Power Bank', 'USPS', '9400111899223355667788', 14900, '2026-12-10'),
  ('ORD-015', 'Grace Rivera', 'Processing', '2 business days', 'Logitech MX Master 3S', 'UPS', 'Pending label creation', 9900, '2026-12-21'),
  ('ORD-016', 'Lucas Wright', 'Returned', 'Return received — inspecting', 'Sonos Era 100 Speaker', 'UPS', '1Z999AA10654321987', 24900, '2026-12-06'),
  ('ORD-017', 'Zara Ahmed', 'Shipped', 'Tomorrow by 9:00 PM', 'Dell XPS 13 Laptop', 'FedEx', '784566554433', 129900, '2026-12-17'),
  ('ORD-018', 'Caleb Foster', 'Cancelled', 'N/A — Authorization voided', 'GoPro HERO13 Black', 'N/A', 'N/A', 39900, '2026-12-19'),
  ('ORD-019', 'Nadia Kowalski', 'Delivered', 'Delivered Dec 18', 'Breville Barista Express', 'UPS', '1Z999AA10333222111', 69900, '2026-12-12'),
  ('ORD-020', 'Ryan Park', 'Shipped', '2 business days', 'Garmin Forerunner 265', 'USPS', '9400111899223311447700', 44900, '2026-12-18')
on conflict (order_id) do nothing;

insert into public.kb_articles (id, title, keywords, content, source_url)
values
  ('KB-101', 'Returns & Refunds Policy', array['return','returns','refund','money back','send back','return window','restocking'],
   'Most items can be returned within 30 days of delivery for a full refund in original condition. Start a prepaid return at nayan-retail.example/returns. Refunds are processed within 5-7 business days after inspection.',
   'https://nayan-retail.example/help/returns'),
  ('KB-102', 'Shipping Options & Delivery Times', array['shipping','delivery','deliver','ship','express','standard','overnight','free shipping','track','eta'],
   'Standard shipping takes 3-5 business days (free on orders over $50). Express shipping takes 1-2 business days ($14.99). Overnight delivery is available on eligible items ordered before 2:00 PM ET ($29.99).',
   'https://nayan-retail.example/help/shipping'),
  ('KB-103', 'Order Cancellations & Modifications', array['cancel','cancellation','cancelled','stop order','change order','modify','address'],
   'Orders can be cancelled within 2 hours of placement directly from your account dashboard. Once an order enters fulfillment or shipping, please refuse delivery or initiate a return after it arrives.',
   'https://nayan-retail.example/help/cancellations'),
  ('KB-104', 'Warranty & ExtendedCare+ Coverage', array['warranty','guarantee','defect','defective','protection','extended care','coverage','repair'],
   'All products include a 1-year manufacturer warranty covering hardware defects. Electronics are eligible for an optional 2-year ExtendedCare+ extended protection plan covering accidental damage and express replacements.',
   'https://nayan-retail.example/help/warranty'),
  ('KB-105', 'Damaged, Defective, or Missing Items', array['damaged','broken','cracked','missing','wrong item','incomplete','lost package','stolen'],
   'If your item arrives damaged, defective, or missing parts, report it within 7 days of delivery for a free replacement or instant refund. Orders marked delivered but missing for 24+ hours qualify for a priority carrier claim.',
   'https://nayan-retail.example/help/damaged-or-missing'),
  ('KB-106', 'Exchanges & Replacements', array['exchange','replace','replacement','swap','size','color','different model'],
   'Direct exchanges for a different size or color are free within 30 days of delivery. Your replacement ships immediately once the carrier scans your return label.',
   'https://nayan-retail.example/help/exchanges'),
  ('KB-107', 'Price Match Guarantee', array['price match','cheaper','discount','lower price','price drop','competitor'],
   'NAYAN''s Project Retail matches identical in-stock items sold by major retailers within 14 days of purchase. Submit the product URL and your order ID at nayan-retail.example/price-match.',
   'https://nayan-retail.example/help/price-match'),
  ('KB-108', 'Payment Methods & Billing', array['payment','pay','credit card','debit','billing','invoice','receipt','charge','apple pay','paypal'],
   'We accept Visa, Mastercard, Amex, Discover, PayPal, Apple Pay, and store gift cards. Cards are authorized at checkout and charged only when items ship. Download invoices anytime from Order History.',
   'https://nayan-retail.example/help/billing'),
  ('KB-109', 'International Shipping & Customs', array['international','global','customs','duties','taxes','canada','europe','uk','worldwide'],
   'NAYAN''s Project Retail ships to over 40 countries via DHL Express. Import duties and taxes are calculated transparently at checkout with no surprise fees on delivery. International returns are accepted within 30 days.',
   'https://nayan-retail.example/help/international-shipping'),
  ('KB-110', 'Gift Cards & Store Credit', array['gift card','store credit','voucher','promo','coupon','balance','redeem'],
   'NAYAN''s Project Retail gift cards never expire and have no maintenance fees. Store credit issued from returns is applied automatically at checkout and can be combined with most promotional codes.',
   'https://nayan-retail.example/help/gift-cards'),
  ('KB-111', 'Account Security & Two-Factor Auth', array['password','login','2fa','security','account','hacked','locked','unauthorized'],
   'Protect your account by enabling two-factor authentication (2FA) under Security Settings. If you suspect unauthorized access or charges, reset your password immediately and ask support to escalate a fraud review.',
   'https://nayan-retail.example/help/account-security'),
  ('KB-112', 'Store Rewards Loyalty Program', array['rewards','points','loyalty','member','tier','cashback','free express'],
   'Store Rewards members earn 2% back in points on every order. Gold tier members ($1,000+ annual spend) receive free express shipping, extended 45-day returns, and dedicated priority support.',
   'https://nayan-retail.example/help/rewards')
on conflict (id) do nothing;

insert into public.tickets (ticket_id, customer_name, reason, priority, sla_response_window, status, order_id)
values
  ('TKT-104215', 'John Carter', 'Weather delay on monitor order; customer requesting expedited replacement option.', 'high', '30 minutes', 'open', 'ORD-004'),
  ('TKT-104216', 'Noah Bennett', 'Hub backlog delay exceeding original delivery window.', 'normal', '2 hours', 'in_progress', 'ORD-012'),
  ('TKT-104217', 'Lucas Wright', 'Customer checking inspection timeline for returned Sonos speaker.', 'low', '2 hours', 'resolved', 'ORD-016')
on conflict (ticket_id) do nothing;
