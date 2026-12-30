
import express from 'express';
import Database from 'better-sqlite3';

const app = express();

app.use(express.json());

const db = new Database('./clients.db');

const validStatuses = ['backlog', 'in-progress', 'complete'];

const closeDb = () => {
  db.close();
  process.exit(0);
};

process.on('SIGTERM', closeDb);
process.on('SIGINT', closeDb);

const getAllClients = () => {
  return db.prepare(`
    SELECT * FROM clients
    ORDER BY
      CASE status
        WHEN 'backlog' THEN 1
        WHEN 'in-progress' THEN 2
        WHEN 'complete' THEN 3
      END,
      priority ASC,
      id ASC
  `).all();
};

const validateId = (id) => {
  if (!Number.isInteger(id) || id < 1) {
    return {
      valid: false,
      messageObj: {
        message: 'Invalid id provided.',
        long_message: 'Id can only be a positive integer.'
      }
    };
  }

  const client = db.prepare(
    'SELECT * FROM clients WHERE id = ?'
  ).get(id);

  if (!client) {
    return {
      valid: false,
      messageObj: {
        message: 'Invalid id provided.',
        long_message: 'Cannot find client with that id.'
      }
    };
  }

  return { valid: true };
};

const validatePriority = (priority) => {
  return Number.isInteger(priority) && priority > 0;
};

app.get('/', (req, res) => {
  return res.status(200).send({
    message: 'SHIPTIVITY API. Read documentation to see API docs'
  });
});

// Get all clients or filter by status
app.get('/api/v1/clients', (req, res) => {
  const status = req.query.status;

  if (status !== undefined) {
    if (!validStatuses.includes(status)) {
      return res.status(400).send({
        message: 'Invalid status provided.',
        long_message: 'Status must be backlog, in-progress or complete.'
      });
    }

    const clients = db.prepare(`
      SELECT * FROM clients
      WHERE status = ?
      ORDER BY priority ASC, id ASC
    `).all(status);

    return res.status(200).send(clients);
  }

  return res.status(200).send(getAllClients());
});

// Get a single client
app.get('/api/v1/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  const { valid, messageObj } = validateId(id);

  if (!valid) {
    return res.status(400).send(messageObj);
  }

  const client = db.prepare(
    'SELECT * FROM clients WHERE id = ?'
  ).get(id);

  return res.status(200).send(client);
});

// Update client status and priority
app.put('/api/v1/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  const { valid, messageObj } = validateId(id);

  if (!valid) {
    return res.status(400).send(messageObj);
  }

  const { status, priority } = req.body || {};

  if (status !== undefined && !validStatuses.includes(status)) {
    return res.status(400).send({
      message: 'Invalid status provided.'
    });
  }

  if (priority !== undefined && !validatePriority(priority)) {
    return res.status(400).send({
      message: 'Invalid priority provided.',
      long_message: 'Priority must be a positive integer.'
    });
  }

  if (status === undefined && priority === undefined) {
    return res.status(200).send(getAllClients());
  }

  const updateClient = db.transaction(() => {
    const client = db.prepare(
      'SELECT * FROM clients WHERE id = ?'
    ).get(id);

    const oldStatus = client.status;
    const newStatus = status === undefined
      ? oldStatus
      : status;

    const getLane = db.prepare(`
      SELECT * FROM clients
      WHERE status = ? AND id != ?
      ORDER BY priority ASC, id ASC
    `);

    const update = db.prepare(`
      UPDATE clients
      SET status = ?, priority = ?
      WHERE id = ?
    `);

    const targetLane = getLane.all(newStatus, id);

    let newPriority;

    if (priority !== undefined) {
      newPriority = priority;
    } else if (oldStatus === newStatus) {
      newPriority = client.priority;
    } else {
      newPriority = targetLane.length + 1;
    }

    newPriority = Math.min(
      newPriority,
      targetLane.length + 1
    );

    targetLane.splice(newPriority - 1, 0, client);

    // Update the destination swimlane
    targetLane.forEach((item, index) => {
      update.run(newStatus, index + 1, item.id);
    });

    // Reorder the original swimlane if the card moved
    if (oldStatus !== newStatus) {
      const sourceLane = getLane.all(oldStatus, id);

      sourceLane.forEach((item, index) => {
        update.run(oldStatus, index + 1, item.id);
      });
    }

    return getAllClients();
  });

  try {
    const clients = updateClient();
    return res.status(200).send(clients);
  } catch (error) {
    console.error(error);

    return res.status(500).send({
      message: 'Unable to update client.'
    });
  }
});

app.listen(3001);
console.log('app running on port', 3001);
