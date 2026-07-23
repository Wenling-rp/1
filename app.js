const express = require('express');
const mysql = require('mysql2');
const session = require('express-session');
const flash = require('connect-flash');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');

const app = express();

// Database connection
const db = mysql.createConnection({
    host: 'c237-meilan-mysql.mysql.database.azure.com',
    user: 'c237_010',
    password: 'c237010@2026!',
    database: 'c237_010_team4_ca2',
    ssl: {
        rejectUnauthorized: false
    }
});

db.connect((err) => {
    if (err) {
        throw err;
    }
    console.log('Connected to database');
});

// Optional database details logging on startup
db.query(
    'SELECT DATABASE() AS dbName, @@hostname AS hostName, CURRENT_USER() AS dbUser',
    (err, results) => {
        if (err) {
            console.error(err);
        } else {
            console.log('Application database details:', results[0]);
        }
    }
);

// Multer Setup
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, 'public/images'); 
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + path.extname(file.originalname));
    }
});
const upload = multer({ storage: storage });

app.use(express.urlencoded({ extended: false }));
app.use(express.static('public'));

// Session Middleware
app.use(session({
    secret: 'secret',
    resave: false,
    saveUninitialized: true,
    cookie: { maxAge: 1000 * 60 * 60 * 24 * 7 }
}));

app.use(flash());

// Setting up EJS
app.set('view engine', 'ejs');

// --- MIDDLEWARES ---

const checkAuthenticated = (req, res, next) => {
    if (req.session.user) {
        return next();
    } else {
        req.flash('error', 'Please log in to view this resource');
        res.redirect('/login');
    }
};

const checkAdmin = (req, res, next) => {
    if (req.session.user && req.session.user.role === 'admin') {
        return next();
    } else {
        req.flash('error', 'Access denied');
        res.redirect('/dashboard');
    }
};

const validateRegistration = (req, res, next) => {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
        req.flash('error', 'All fields are required.');
        req.flash('formData', req.body);
        return res.redirect('/register');
    }

    
    if (password.length < 6) {
        req.flash('error', 'Password should be at least 6 characters long');
        req.flash('formData', req.body);
        return res.redirect('/register');
    }
    

    if (password.length < 6) {
        req.flash('error', 'Password must be at least 6 characters long.');
        req.flash('formData', req.body);
        return res.redirect('/register');
    }


    next();
};

// --- ROUTES ---

// Home Route
app.get('/', (req, res) => {
    res.render('index', { user: req.session.user, messages: req.flash('success') });
});

// Register Routes
app.get('/register', (req, res) => {
    res.render('register', { messages: req.flash('error'), formData: req.flash('formData')[0] });
});

app.post('/register', validateRegistration, (req, res) => {
    // 1. Destructure fields from the request body
    const { name, email, password, role = "user" } = req.body;

    // 2. Validate required fields (fixed missing || syntax)
    if (!name || !email || !password) {
        req.flash('error', 'All fields are required.');
        req.flash('formData', req.body);
        return res.redirect('/register');
    }

    // 3. Check if email already exists in the database
    const checkSql = 'SELECT * FROM new_table WHERE email = ?';

    db.query(checkSql, [email], (err, results) => {
        if (err) throw err;

        if (results.length > 0) {
            req.flash('error', 'Email already exists');
            req.flash('formData', req.body);
            return res.redirect('/register');
        }

        // 4. Hash password before inserting into database
        const hashedPassword = crypto
            .createHash('sha256')
            .update(password)
            .digest('hex');

        // 5. Insert new user into database
        const insertSql = 'INSERT INTO new_table (name, email, password, role) VALUES (?, ?, ?, ?)';

        db.query(insertSql, [name, email, hashedPassword, role], (err, result) => {
            if (err) throw err;

            req.flash('success', 'Registration successful! Please log in.');
            res.redirect('/login');
        });
    });
});
// Login Routes
app.get('/login', (req, res) => {
    res.render('login', { 
        messages: req.flash('success'), 
        errors: req.flash('error') 
    });
});

app.post('/login', (req, res) => {
    const { email, password } = req.body;

    if (!email || !password) {
        req.flash('error', 'All fields are required.');
        return res.redirect('/login');
    }

    // Hash the entered password
    const hashedPassword = crypto
        .createHash('sha256')
        .update(password)
        .digest('hex');

    const sql = 'SELECT * FROM new_table WHERE email = ? AND password = ?';

    db.query(sql, [email, hashedPassword], (err, results) => {
        if (err) throw err;

        if (results.length > 0) {
            req.session.user = results[0];
            req.flash('success', 'Login successful!');
            res.redirect('/dashboard');
        } else {
            req.flash('error', 'Invalid email or password.');
            res.redirect('/login');
        }
    });
});

// Single Consolidated Dashboard Route
app.get('/dashboard', checkAuthenticated, (req, res) => {
    const search = (req.query.search || '').trim();

    let sql = 'SELECT * FROM trip WHERE user_id = ?';
    const params = [req.session.user.id];

    // Optional Search Filter
    if (search) {
        sql += ' AND (country LIKE ? OR city LIKE ?)';
        const searchTerm = `%${search}%`;
        params.push(searchTerm, searchTerm);
    }

    sql += ' ORDER BY flight_date ASC';

    db.query(sql, params, (err, results) => {
        if (err) {
            console.error('Dashboard error:', err);
            req.flash('error', 'Unable to load dashboard.');
            return res.redirect('/');
        }

        // Categorize filtered results into upcoming and past
        const upcomingTrips = results.filter(trip => !trip.visited);
        const pastTrips = results.filter(trip => Boolean(trip.visited));

        // Render view with all variables available
        res.render('dashboard', { 
            user: req.session.user, 
            trips: results,            // All (filtered) trips
            upcomingTrips: upcomingTrips, // Categorized upcoming trips
            pastTrips: pastTrips,         // Categorized past trips
            search: search,               // Current search query
            messages: req.flash('success'),
            errors: req.flash('error') 
        });
    });
});

// View Single Trip Route
app.get('/viewTrip/:id', checkAuthenticated, (req, res) => {
    const sql = `
        SELECT * FROM trip 
        WHERE trip_id = ? 
        AND user_id = ?
    `;

    db.query(sql, [req.params.id, req.session.user.id], (err, results) => {
        if (err) throw err;

        if (results.length === 0) {
            req.flash('error', 'Trip not found.');
            return res.redirect('/dashboard');
        }

        res.render('viewTrip', {
            user: req.session.user,
            trip: results[0]
        });
    });
});

// --- TRIP CRUD ROUTES ---

// Render Add Trip form
app.get('/addTrip', checkAuthenticated, (req, res) => {
    res.render('addTrip', { user: req.session.user });
});

// Process Add Trip form
app.post('/addTrip', checkAuthenticated, upload.single('flag'), (req, res) => {
    const { 
        country, 
        city, 
        flight_date, 
        return_date, 
        flight_number, 
        hotel, 
        itinerary, 
        estimated_cost, 
        packing_list,
        visited,
        rating,
        experience
    } = req.body;

    let flag = '';
    if (req.file) {
        flag = req.file.filename;
    }

    const visitedValue = visited === 'on' ? 1 : 0;

    const sql = `INSERT INTO trip 
        (user_id, country, flag, city, flight_date, return_date, flight_number, hotel, itinerary, estimated_cost, packing_list, visited, rating, experience) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    db.query(sql, [
        req.session.user.id,
        country || '', 
        flag, 
        city || '', 
        flight_date || null, 
        return_date || null, 
        flight_number || null, 
        hotel || null, 
        itinerary || null, 
        estimated_cost || null, 
        packing_list || null,
        visitedValue,
        rating || null,
        experience || null
    ], (err, result) => {
        if (err) {
            console.error('Error code:', err.code);
            console.error('Error message:', err.sqlMessage);
            console.error('Full error:', err);

            return res.status(500).send(`
                <h2>Unable to add trip</h2>
                <p><strong>Error code:</strong> ${err.code}</p>
                <p><strong>Error message:</strong> ${err.sqlMessage}</p>
                <a href="/addTrip">Go back</a>
            `);
        }

        req.flash('success', 'Trip plan created successfully!');
        res.redirect('/dashboard');
    });
});

// Edit Trip Form
app.get('/editTrip/:id', checkAuthenticated, (req, res) => {
    const sql = 'SELECT * FROM trip WHERE trip_id = ? AND user_id = ?';
    db.query(sql, [req.params.id, req.session.user.id], (err, results) => {
        if (err) throw err;
        if (results.length === 0) {
            req.flash('error', 'Trip not found or unauthorized access.');
            return res.redirect('/dashboard');
        }
        res.render('editTrip', { user: req.session.user, trip: results[0] });
    });
});

// Process Edit Trip Form
app.post('/editTrip/:id', checkAuthenticated, upload.single('flag'), (req, res) => {
    const tripId = req.params.id;
    const { 
        country, 
        city, 
        flight_date, 
        return_date, 
        flight_number, 
        hotel, 
        itinerary, 
        estimated_cost, 
        packing_list,
        visited,
        rating,
        experience
    } = req.body;

    let flag = req.body.currentImage || ''; 
    if (req.file) {
        flag = req.file.filename;
    }

    const visitedValue = visited === 'on' ? 1 : 0;

    const sql = `UPDATE trip SET 
        country = ?, flag = ?, city = ?, flight_date = ?, return_date = ?, flight_number = ?, hotel = ?, itinerary = ?, estimated_cost = ?, packing_list = ?, visited = ?, rating = ?, experience = ? 
        WHERE trip_id = ? AND user_id = ?`;

    db.query(sql, [
        country || '', 
        flag, 
        city || '', 
        flight_date || null, 
        return_date || null, 
        flight_number || null, 
        hotel || null, 
        itinerary || null, 
        estimated_cost || null, 
        packing_list || null, 
        visitedValue,
        rating || null,
        experience || null,
        tripId,
        req.session.user.id
    ], (err, result) => {
        if (err) {
            console.error('Error updating trip:', err);
            req.flash('error', 'Unable to update trip.');
            return res.redirect('/editTrip/' + tripId);
        }

        req.flash('success', 'Trip updated successfully!');
        res.redirect('/dashboard');
    });
});

// Toggle trip visited status
app.post('/trip/toggle-visited/:id', checkAuthenticated, (req, res) => {
    const sql = `
        UPDATE trip 
        SET visited = NOT visited 
        WHERE trip_id = ? AND user_id = ?
    `;

    db.query(sql, [req.params.id, req.session.user.id], (err, result) => {
        if (err) {
            console.error('Error updating trip status:', err);
            req.flash('error', 'Unable to update trip status.');
            return res.redirect('/dashboard');
        }

        if (result.affectedRows === 0) {
            req.flash('error', 'Trip not found.');
            return res.redirect('/dashboard');
        }

        req.flash('success', 'Trip status updated.');
        res.redirect('/dashboard');
    });
});

// Delete Trip
app.get('/deleteTrip/:id', checkAuthenticated, (req, res) => {
    const sql = 'DELETE FROM trip WHERE trip_id = ? AND user_id = ?';
    db.query(sql, [req.params.id, req.session.user.id], (err, result) => {
        if (err) throw err;
        req.flash('success', 'Trip plan removed successfully.');
        res.redirect('/dashboard');
    });
});

// --- ACCOUNT SELF-DELETION ---
app.get('/deleteMyAccount', checkAuthenticated, (req, res) => {
    const userId = req.session.user.id;

    // 1. Delete all photos belonging to the user
    const deletePhotosSql = 'DELETE FROM photo WHERE user_id = ?';
    db.query(deletePhotosSql, [userId], (err, result) => {
        if (err) throw err;

        // 2. Delete all trips belonging to the user
        const deleteTripsSql = 'DELETE FROM trip WHERE user_id = ?';
        db.query(deleteTripsSql, [userId], (err, result) => {
            if (err) throw err;

            // 3. Delete the core user profile
            const deleteUserSql = 'DELETE FROM new_table WHERE id = ?';
            db.query(deleteUserSql, [userId], (err, result) => {
                if (err) throw err;

                // 4. Destroy active session and redirect home
                req.session.destroy((err) => {
                    if (err) throw err;
                    res.redirect('/');
                });
            });
        });
    });
});

// --- ADMIN CONTROL ROUTES ---

app.get('/admin', checkAuthenticated, checkAdmin, (req, res) => {
    const email = (req.query.email || '').trim();
    const role = (req.query.role || '').trim();

    let sql = 'SELECT id, name, email, role FROM new_table WHERE 1 = 1';
    const params = [];

    if (email) {
        sql += ' AND email LIKE ?';
        params.push(`%${email}%`);
    }

    if (role === 'user' || role === 'admin') {
        sql += ' AND role = ?';
        params.push(role);
    }

    sql += ' ORDER BY id ASC';

    db.query(sql, params, (err, results) => {
        if (err) throw err;
        res.render('admin', {
            user: req.session.user,
            users: results,
            filters: { email, role },
            messages: req.flash('success'),
            errors: req.flash('error')
        });
    });
});

// Change a user's role between user and admin
app.post('/admin/changeRole/:id', checkAuthenticated, checkAdmin, (req, res) => {
    const targetUserId = Number(req.params.id);

    // Prevent the logged-in admin from removing their own admin access
    if (targetUserId === req.session.user.id) {
        req.flash('error', 'You cannot change your own role while logged in.');
        return res.redirect('/admin');
    }

    const findUserSql = 'SELECT id, role FROM new_table WHERE id = ?';
    db.query(findUserSql, [targetUserId], (err, results) => {
        if (err) throw err;

        if (results.length === 0) {
            req.flash('error', 'User not found.');
            return res.redirect('/admin');
        }

        const newRole = results[0].role === 'admin' ? 'user' : 'admin';
        const updateRoleSql = 'UPDATE new_table SET role = ? WHERE id = ?';

        db.query(updateRoleSql, [newRole, targetUserId], (err) => {
            if (err) throw err;
            req.flash('success', `User role changed to ${newRole}.`);
            return res.redirect('/admin');
        });
    });
});
app.get('/deleteUser/:email', checkAuthenticated, checkAdmin, (req, res) => {
    const userEmail = req.params.email;

    // 1. Delete associated photos first
    const sqlPhotos = 'DELETE FROM photo WHERE user_id = (SELECT id FROM new_table WHERE email = ?)';
    db.query(sqlPhotos, [userEmail], (err, result) => {
        if (err) throw err;

        // 2. Delete associated trips second
        const sqlTrips = 'DELETE FROM trip WHERE user_id = (SELECT id FROM new_table WHERE email = ?)';
        db.query(sqlTrips, [userEmail], (err, result) => {
            if (err) throw err;

            // 3. Delete the user account from new_table
            const sqlUser = 'DELETE FROM new_table WHERE email = ?';
            db.query(sqlUser, [userEmail], (err, result) => {
                if (err) throw err;
                req.flash('success', 'User and all associated data removed successfully');
                res.redirect('/admin');
            });
        });
    });
});
// Logout Route
app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

// 2. POST: Add a new photo record
app.post('/photos/add', upload.single('image'), (req, res) => {
    if (!req.session.user) return res.redirect('/login');

    const userId = req.session.user.id;
    const { country, city, date_visited, details } = req.body;
    const image = req.file ? req.file.filename : '';

    const sql = `INSERT INTO photo (user_id, country, city, date_visited, details, image) VALUES (?, ?, ?, ?, ?, ?)`;

    db.query(sql, [userId, country, city, date_visited, details, image], (err) => {
        if (err) throw err;
        res.redirect('/photos');
    });
});

// 3. GET: Display edit photo page
app.get('/photos/edit/:id', (req, res) => {
    if (!req.session.user) return res.redirect('/login');

    const photoId = req.params.id;
    const userId = req.session.user.id;
    const sql = 'SELECT * FROM photo WHERE id = ? AND user_id = ?';

    db.query(sql, [photoId, userId], (err, results) => {
        if (err) throw err;
        if (results.length === 0) return res.redirect('/photos');

        res.render('editPhoto', { photo: results[0] });
    });
});

// 4. POST: Save edited photo details
app.post('/photos/edit/:id', upload.single('image'), (req, res) => {
    if (!req.session.user) return res.redirect('/login');

    const photoId = req.params.id;
    const userId = req.session.user.id;
    const { country, city, date_visited, details, currentImage } = req.body;
    const image = req.file ? req.file.filename : currentImage;

    const sql = `UPDATE photo SET country = ?, city = ?, date_visited = ?, details = ?, image = ? WHERE id = ? AND user_id = ?`;

    db.query(sql, [country, city, date_visited, details, image, photoId, userId], (err) => {
        if (err) throw err;
        res.redirect('/photos');
    });
});

// 5. GET: Delete a photo record
app.get('/photos/delete/:id', (req, res) => {
    if (!req.session.user) return res.redirect('/login');

    const photoId = req.params.id;
    const userId = req.session.user.id;
    const sql = 'DELETE FROM photo WHERE id = ? AND user_id = ?';

    db.query(sql, [photoId, userId], (err) => {
        if (err) throw err;
        res.redirect('/photos');
    });
});

app.get('/photos', (req, res) => {
    if (!req.session.user) {
        return res.redirect('/login');
    }

    const userId = req.session.user.id;
    const searchQuery = req.query.search || '';

    let sql = 'SELECT * FROM photo WHERE user_id = ?';
    let queryParams = [userId];

    // If the user typed a search term, filter by country OR city
    if (searchQuery) {
        sql += ' AND (country LIKE ? OR city LIKE ?)';
        queryParams.push(`%${searchQuery}%`, `%${searchQuery}%`);
    }

    sql += ' ORDER BY date_visited DESC';

    db.query(sql, queryParams, (err, results) => {
        if (err) throw err;

        res.render('photos', {
            photos: results,
            search: searchQuery,
            messages: req.flash ? req.flash('messages') : []
        });
    });
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server is running on port http://localhost:${PORT}`);
});
