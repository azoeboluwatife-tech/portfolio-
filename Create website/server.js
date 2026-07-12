const express = require('express');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const compression = require('compression');
const nodemailer = require('nodemailer');
const { body, validationResult } = require('express-validator');
require('dotenv').config();

// ═══════════════════════════════════════════════════════════════
// ZB TECH HUB - BACKEND SERVER
// Serves the original HTML + provides full API
// ═══════════════════════════════════════════════════════════════

const app = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ────────────────────────────────────────────────
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://cdnjs.cloudflare.com"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
            fontSrc: ["'self'", "https://cdnjs.cloudflare.com", "data:"],
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'"],
        },
    },
    crossOriginEmbedderPolicy: false,
}));
app.use(cors({ origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000', 'https://zbtechhub.com'], credentials: true }));
app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(morgan(':method :url :status :response-time ms'));

// Rate limiting
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100, message: { success: false, message: 'Too many requests.' } });
const contactLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, message: { success: false, message: 'Contact limit reached. Try again in an hour.' } });

// ── Data Store ──────────────────────────────────────────────
const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const CONTACTS_FILE = path.join(DATA_DIR, 'contacts.json');
const APPOINTMENTS_FILE = path.join(DATA_DIR, 'appointments.json');
const ANALYTICS_FILE = path.join(DATA_DIR, 'analytics.json');

function loadJSON(file, defaultVal = []) {
    try { if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { console.error(`Error loading ${file}:`, e.message); }
    return defaultVal;
}
function saveJSON(file, data) { fs.writeFileSync(file, JSON.stringify(data, null, 2)); }

// ── Email ─────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT) || 587,
    secure: false,
    auth: { user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '' },
});

// ═══════════════════════════════════════════════════════════════
// API ROUTES
// ═══════════════════════════════════════════════════════════════

app.get('/api/health', (req, res) => {
    res.json({ status: 'healthy', timestamp: new Date().toISOString(), uptime: process.uptime(), service: 'ZB Tech Hub API' });
});

app.post('/api/contact', apiLimiter, contactLimiter, [
    body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name must be 2-100 characters'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
    body('phone').optional().trim(),
    body('service').optional().trim().isIn(['web', 'mobile', 'software', 'data', 'other']),
    body('message').trim().isLength({ min: 10, max: 2000 }).withMessage('Message must be 10-2000 characters'),
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });

    const { name, email, phone, service, message } = req.body;
    const contact = {
        id: Date.now().toString(36) + Math.random().toString(36).substr(2, 5),
        name, email, phone: phone || null, service: service || 'other', message,
        ip: req.ip, userAgent: req.headers['user-agent'],
        createdAt: new Date().toISOString(), status: 'new'
    };

    const contacts = loadJSON(CONTACTS_FILE);
    contacts.push(contact);
    saveJSON(CONTACTS_FILE, contacts);

    // Email notification + auto-reply
    try {
        await transporter.sendMail({
            from: `\"ZB Tech Hub\" <${process.env.SMTP_USER}>`,
            to: process.env.NOTIFY_EMAIL || 'contact@zbtechhub.com',
            subject: `New Contact: ${name}`,
            html: `<h2>New Contact</h2><p><strong>Name:</strong> ${name}</p><p><strong>Email:</strong> ${email}</p><p><strong>Phone:</strong> ${phone || 'N/A'}</p><p><strong>Service:</strong> ${service || 'General'}</p><p><strong>Message:</strong> ${message}</p>`
        });
        await transporter.sendMail({
            from: `\"ZB Tech Hub\" <${process.env.SMTP_USER}>`,
            to: email,
            subject: 'We Received Your Message - ZB Tech Hub',
            html: `<div style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif"><div style="background:#0f172a;padding:30px;text-align:center"><h1 style="color:#06b6d4;margin:0">ZB Tech Hub</h1></div><div style="padding:30px;background:#f8fafc"><h2 style="color:#1e293b">Hi ${name},</h2><p style="color:#475569">Thank you for reaching out! We\'ve received your message and will get back to you within 24 hours.</p><p style="color:#475569">Need urgent help? Call <a href="tel:09075864681" style="color:#06b6d4">0907 586 4681</a></p></div></div>`
        });
    } catch (e) { console.error('Email failed:', e.message); }

    res.status(201).json({ success: true, message: 'Message received! We will contact you within 24 hours.', contactId: contact.id });
});

app.post('/api/appointment', apiLimiter, contactLimiter, [
    body('name').trim().isLength({ min: 2, max: 100 }),
    body('email').isEmail().normalizeEmail(),
    body('phone').trim(),
    body('date').isISO8601(),
    body('time').matches(/^([01]?[0-9]|2[0-3]):[0-5][0-9]$/),
    body('service').trim().isIn(['web', 'mobile', 'software', 'data', 'consultation']),
    body('notes').optional().trim().isLength({ max: 500 }),
], async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });

    const { name, email, phone, date, time, service, notes } = req.body;
    const appointments = loadJSON(APPOINTMENTS_FILE);
    if (appointments.some(a => a.date === date && a.time === time && a.status !== 'cancelled')) {
        return res.status(409).json({ success: false, message: 'This time slot is already booked.' });
    }

    const apt = { id: 'APT-' + Date.now().toString(36).toUpperCase(), name, email, phone, date, time, service, notes: notes || '', status: 'confirmed', createdAt: new Date().toISOString(), ip: req.ip };
    appointments.push(apt);
    saveJSON(APPOINTMENTS_FILE, appointments);

    try {
        await transporter.sendMail({
            from: `\"ZB Tech Hub\" <${process.env.SMTP_USER}>`,
            to: email,
            subject: `Appointment Confirmed - ${date} at ${time}`,
            html: `<div style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif"><div style="background:#0f172a;padding:30px;text-align:center"><h1 style="color:#06b6d4;margin:0">Appointment Confirmed</h1></div><div style="padding:30px;background:#f8fafc"><p style="color:#475569">Hi ${name},</p><p style="color:#475569">Your appointment is confirmed:</p><div style="background:#e0f2fe;padding:20px;border-radius:8px;margin:20px 0"><p><strong>Date:</strong> ${date}</p><p><strong>Time:</strong> ${time}</p><p><strong>Service:</strong> ${service}</p><p><strong>Ref:</strong> ${apt.id}</p></div></div></div>`
        });
    } catch (e) { console.error('Confirmation email failed:', e.message); }

    res.status(201).json({ success: true, message: 'Appointment booked!', appointment: apt });
});

app.post('/api/analytics/pageview', apiLimiter, (req, res) => {
    const { page, referrer, duration } = req.body;
    const analytics = loadJSON(ANALYTICS_FILE, { pageViews: [], events: [] });
    analytics.pageViews.push({ page: page || 'unknown', referrer: referrer || 'direct', ip: req.ip, userAgent: req.headers['user-agent'], duration: duration || 0, timestamp: new Date().toISOString() });
    if (analytics.pageViews.length > 10000) analytics.pageViews = analytics.pageViews.slice(-10000);
    saveJSON(ANALYTICS_FILE, analytics);
    res.json({ success: true });
});

app.get('/api/analytics', (req, res) => {
    const analytics = loadJSON(ANALYTICS_FILE, { pageViews: [], events: [] });
    const today = new Date().toISOString().split('T')[0];
    const todayViews = analytics.pageViews.filter(v => v.timestamp.startsWith(today)).length;
    res.json({ todayViews, totalViews: analytics.pageViews.length, uniqueVisitors: new Set(analytics.pageViews.map(v => v.ip)).size, recentContacts: loadJSON(CONTACTS_FILE).slice(-10).reverse(), recentAppointments: loadJSON(APPOINTMENTS_FILE).slice(-10).reverse() });
});

app.get('/api/contacts', (req, res) => {
    const contacts = loadJSON(CONTACTS_FILE);
    res.json({ success: true, count: contacts.length, data: contacts.reverse() });
});

app.get('/api/appointments', (req, res) => {
    const appointments = loadJSON(APPOINTMENTS_FILE);
    res.json({ success: true, count: appointments.length, data: appointments.reverse() });
});

app.patch('/api/contacts/:id', [body('status').isIn(['new', 'contacted', 'in-progress', 'closed'])], (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
    const contacts = loadJSON(CONTACTS_FILE);
    const contact = contacts.find(c => c.id === req.params.id);
    if (!contact) return res.status(404).json({ success: false, message: 'Contact not found' });
    contact.status = req.body.status;
    contact.updatedAt = new Date().toISOString();
    saveJSON(CONTACTS_FILE, contacts);
    res.json({ success: true, contact });
});

app.get('/api/services', (req, res) => {
    res.json({
        success: true,
        services: [
            { id: 'web', name: 'Web Design & Development', icon: 'fa-code', description: 'Stunning, ultra-fast websites engineered for maximum user engagement and clean SEO architecture.', features: ['Responsive Design', 'SEO Optimization', 'CMS Integration', 'E-commerce', 'Performance Tuning'], startingPrice: '₦150,000' },
            { id: 'mobile', name: 'Mobile App Development', icon: 'fa-mobile-screen-button', description: 'Native and cross-platform Android & iOS mobile applications with sleek UIs and rugged backends.', features: ['iOS & Android', 'React Native / Flutter', 'Push Notifications', 'Offline Support', 'App Store Publishing'], startingPrice: '₦300,000' },
            { id: 'software', name: 'Custom Software Development', icon: 'fa-terminal', description: 'Custom, heavy-duty software platforms automated to handle your enterprise business logic perfectly.', features: ['ERP Systems', 'CRM Solutions', 'Workflow Automation', 'API Development', 'Cloud Deployment'], startingPrice: '₦500,000' },
            { id: 'data', name: 'Data Analysis & Visualization', icon: 'fa-chart-pie', description: 'Transforming chaotic company records into crystalline, actionable dashboards that optimize your revenue.', features: ['Business Intelligence', 'Predictive Analytics', 'Dashboard Creation', 'Data Cleaning', 'Report Automation'], startingPrice: '₦100,000' }
        ]
    });
});

app.get('/api/business', (req, res) => {
    res.json({
        success: true,
        business: {
            name: 'ZB Tech Hub', tagline: 'Premium Web, App & Data Solutions in Nigeria',
            phone: '09075864681', phoneFormatted: '0907 586 4681', email: 'contact@zbtechhub.com',
            linkedin: 'https://www.linkedin.com/in/boluwatife-agboola-2b95b839b',
            location: 'Nigeria (All States)', hours: { monday: 'Open 24 Hours', tuesday: 'Open 24 Hours', wednesday: 'Open until 11:30 PM', thursday: 'Open until 11:30 PM', friday: 'Open until 11:30 PM', saturday: 'Open until 11:30 PM', sunday: 'Open until 11:30 PM' },
            structure: 'Women-Owned', booking: 'By Appointment Only', founded: 2024
        }
    });
});

// ═══════════════════════════════════════════════════════════════
// SERVE THE ORIGINAL HTML
// ═══════════════════════════════════════════════════════════════

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handlers
app.use((err, req, res, next) => {
    console.error('Error:', err.stack);
    res.status(err.status || 500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Something went wrong!' : err.message });
});
app.use((req, res) => { res.status(404).json({ success: false, message: 'Not found' }); });

app.listen(PORT, () => {
    console.log(`\n🔷 ZB Tech Hub Backend running on http://localhost:${PORT}`);
    console.log(`   API docs: http://localhost:${PORT}/api/health\n`);
});

module.exports = app;
