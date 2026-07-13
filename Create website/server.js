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

// CORS - Allow requests from the same origin
app.use(cors({
    origin: function(origin, callback) {
        const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000', 'http://localhost:*', 'https://zbtechhub.com'];
        if (!origin || allowedOrigins.includes(origin) || origin.includes('localhost')) {
            callback(null, true);
        } else {
            callback(new Error('Not allowed by CORS'));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(compression());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(morgan(':method :url :status :response-time ms'));

// Rate limiting
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 100, message: { success: false, message: 'Too many requests.' } });
const contactLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: { success: false, message: 'Contact limit reached. Try again in an hour.' } });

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
// Using a mock email setup for development - in production, configure real SMTP
const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.mailtrap.io',
    port: parseInt(process.env.SMTP_PORT) || 2525,
    secure: false,
    auth: { 
        user: process.env.SMTP_USER || 'demo', 
        pass: process.env.SMTP_PASS || 'demo'
    },
    logger: false,
    debug: false
});

// Test email connection on startup
transporter.verify((error, success) => {
    if (error) {
        console.warn('⚠️  Email service not configured - notifications will be logged only');
    } else {
        console.log('✅ Email service ready');
    }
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
    try {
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
                from: `"ZB Tech Hub" <${process.env.SMTP_USER || 'noreply@zbtechhub.com'}>`,
                to: process.env.NOTIFY_EMAIL || 'contact@zbtechhub.com',
                subject: `New Contact: ${name}`,
                html: `<h2>New Contact</h2><p><strong>Name:</strong> ${name}</p><p><strong>Email:</strong> ${email}</p><p><strong>Phone:</strong> ${phone || 'N/A'}</p><p><strong>Service:</strong> ${service}</p><p><strong>Message:</strong> ${message}</p>`
            });
            await transporter.sendMail({
                from: `"ZB Tech Hub" <${process.env.SMTP_USER || 'noreply@zbtechhub.com'}>`,
                to: email,
                subject: 'We Received Your Message - ZB Tech Hub',
                html: `<div style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif"><div style="background:#0f172a;padding:30px;text-align:center"><h1 style="color:#06b6d4;margin:0">ZB Tech Hub</h1></div><div style="padding:20px"><p>Hi ${name},</p><p>Thank you for reaching out to us. We received your message and will get back to you within 24 hours.</p><p>Best regards,<br>ZB Tech Hub Team</p></div></div>`
            });
        } catch (e) { 
            console.error('Email failed:', e.message);
            // Don't fail the request if email fails
        }

        res.status(201).json({ success: true, message: 'Message received! We will contact you within 24 hours.', contactId: contact.id });
    } catch(err) {
        console.error('Contact endpoint error:', err);
        res.status(500).json({ success: false, message: 'Failed to save contact' });
    }
});

app.post('/api/appointment', apiLimiter, contactLimiter, [
    body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name required'),
    body('email').isEmail().normalizeEmail().withMessage('Valid email required'),
    body('phone').trim().isLength({ min: 5 }).withMessage('Phone required'),
    body('date').custom(val => {
        if (!val) throw new Error('Date required');
        return true;
    }),
    body('time').custom(val => {
        if (!val) throw new Error('Time required');
        return true;
    }),
    body('service').trim().isIn(['web', 'mobile', 'software', 'data', 'consultation']).withMessage('Invalid service'),
    body('notes').optional().trim().isLength({ max: 500 }),
], async (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array() });
        }

        const { name, email, phone, date, time, service, notes } = req.body;
        const appointments = loadJSON(APPOINTMENTS_FILE);
        
        // Check if slot is available
        if (appointments.some(a => a.date === date && a.time === time && a.status !== 'cancelled')) {
            return res.status(409).json({ success: false, message: 'This time slot is already booked.' });
        }

        const apt = { 
            id: 'APT-' + Date.now().toString(36).toUpperCase(), 
            name, email, phone, date, time, service, notes: notes || '', 
            status: 'confirmed', createdAt: new Date().toISOString(), 
            ip: req.ip
        };
        
        appointments.push(apt);
        saveJSON(APPOINTMENTS_FILE, appointments);

        // Send confirmation email
        try {
            await transporter.sendMail({
                from: `"ZB Tech Hub" <${process.env.SMTP_USER || 'noreply@zbtechhub.com'}>`,
                to: email,
                subject: `Appointment Confirmed - ${date} at ${time}`,
                html: `<div style="max-width:600px;margin:0 auto;font-family:Arial,sans-serif"><div style="background:#0f172a;padding:30px;text-align:center"><h1 style="color:#06b6d4;margin:0">Appointment Confirmed</h1></div><div style="padding:20px"><p>Hi ${name},</p><p><strong>Your appointment has been confirmed!</strong></p><p><strong>Date:</strong> ${date}</p><p><strong>Time:</strong> ${time}</p><p><strong>Service:</strong> ${service}</p><p><strong>Confirmation ID:</strong> ${apt.id}</p><p>Thank you!</p></div></div>`
            });
        } catch (e) { 
            console.error('Confirmation email failed:', e.message);
        }

        res.status(201).json({ success: true, message: 'Appointment booked! Check your email for confirmation.', appointment: apt });
    } catch(err) {
        console.error('Appointment endpoint error:', err);
        res.status(500).json({ success: false, message: 'Failed to book appointment' });
    }
});

app.post('/api/analytics/pageview', apiLimiter, (req, res) => {
    try {
        const { page, referrer, duration } = req.body;
        const analytics = loadJSON(ANALYTICS_FILE, { pageViews: [], events: [] });
        analytics.pageViews.push({ 
            page: page || 'unknown', 
            referrer: referrer || 'direct', 
            ip: req.ip, 
            userAgent: req.headers['user-agent'], 
            duration: duration || 0, 
            timestamp: new Date().toISOString()
        });
        if (analytics.pageViews.length > 10000) analytics.pageViews = analytics.pageViews.slice(-10000);
        saveJSON(ANALYTICS_FILE, analytics);
        res.json({ success: true });
    } catch(err) {
        console.error('Analytics endpoint error:', err);
        res.json({ success: false });
    }
});

app.get('/api/analytics', (req, res) => {
    try {
        const analytics = loadJSON(ANALYTICS_FILE, { pageViews: [], events: [] });
        const today = new Date().toISOString().split('T')[0];
        const todayViews = analytics.pageViews.filter(v => v.timestamp.startsWith(today)).length;
        res.json({ 
            todayViews, 
            totalViews: analytics.pageViews.length, 
            uniqueVisitors: new Set(analytics.pageViews.map(v => v.ip)).size, 
            recentContacts: loadJSON(CONTACTS_FILE).slice(-10).reverse(),
            upcomingAppointments: loadJSON(APPOINTMENTS_FILE).filter(a => a.status === 'confirmed').slice(-5).reverse()
        });
    } catch(err) {
        res.status(500).json({ success: false, message: 'Failed to fetch analytics' });
    }
});

app.get('/api/contacts', (req, res) => {
    try {
        const contacts = loadJSON(CONTACTS_FILE);
        res.json({ success: true, count: contacts.length, data: contacts.reverse() });
    } catch(err) {
        res.status(500).json({ success: false, message: 'Failed to fetch contacts' });
    }
});

app.get('/api/appointments', (req, res) => {
    try {
        const appointments = loadJSON(APPOINTMENTS_FILE);
        res.json({ success: true, count: appointments.length, data: appointments.reverse() });
    } catch(err) {
        res.status(500).json({ success: false, message: 'Failed to fetch appointments' });
    }
});

app.patch('/api/contacts/:id', [body('status').isIn(['new', 'contacted', 'in-progress', 'closed'])], (req, res) => {
    try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) return res.status(400).json({ success: false, errors: errors.array() });
        const contacts = loadJSON(CONTACTS_FILE);
        const contact = contacts.find(c => c.id === req.params.id);
        if (!contact) return res.status(404).json({ success: false, message: 'Contact not found' });
        contact.status = req.body.status;
        contact.updatedAt = new Date().toISOString();
        saveJSON(CONTACTS_FILE, contacts);
        res.json({ success: true, contact });
    } catch(err) {
        res.status(500).json({ success: false, message: 'Failed to update contact' });
    }
});

app.get('/api/services', (req, res) => {
    res.json({
        success: true,
        services: [
            { id: 'web', name: 'Web Design & Development', icon: 'fa-code', description: 'Stunning, ultra-fast websites engineered for maximum user engagement and clean SEO architecture.', features: ['Responsive Design', 'SEO Optimized', 'Fast Loading'], startingPrice: '₦50,000' },
            { id: 'mobile', name: 'Mobile App Development', icon: 'fa-mobile-screen-button', description: 'Native and cross-platform Android & iOS mobile applications with sleek UIs and rugged backends.', features: ['iOS & Android', 'Cross-platform', 'Scalable'], startingPrice: '₦100,000' },
            { id: 'software', name: 'Custom Software Development', icon: 'fa-terminal', description: 'Custom, heavy-duty software platforms automated to handle your enterprise business logic perfectly.', features: ['Enterprise Grade', 'Scalable', 'Secure'], startingPrice: '₦150,000' },
            { id: 'data', name: 'Data Analysis & Visualization', icon: 'fa-chart-pie', description: 'Transforming chaotic company records into crystalline, actionable dashboards that optimize your revenue.', features: ['Dashboards', 'Real-time Analytics', 'Insights'], startingPrice: '₦75,000' }
        ]
    });
});

app.get('/api/business', (req, res) => {
    res.json({
        success: true,
        business: {
            name: 'ZB Tech Hub', 
            tagline: 'Premium Web, App & Data Solutions in Nigeria',
            phone: '09075864681', 
            phoneFormatted: '0907 586 4681', 
            email: 'contact@zbtechhub.com',
            linkedin: 'https://www.linkedin.com/in/boluwatife-agboola-2b95b839b',
            location: 'Nigeria (All States)', 
            hours: { 
                monday: 'Open 24 Hours', 
                tuesday: 'Open 24 Hours', 
                wednesday: 'Open until 11:30 PM', 
                thursday: 'Open until 11:30 PM', 
                friday: 'Open until 11:30 PM',
                saturday: 'Open until 11:30 PM',
                sunday: 'Open until 11:30 PM'
            },
            structure: 'Innovative Tech Company', 
            booking: 'By Appointment Only', 
            founded: 2024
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

app.use((req, res) => { 
    res.status(404).json({ success: false, message: 'Not found' }); 
});

app.listen(PORT, () => {
    console.log(`\n🔷 ZB Tech Hub Backend running on http://localhost:${PORT}`);
    console.log(`   API docs: http://localhost:${PORT}/api/health\n`);
});

module.exports = app;