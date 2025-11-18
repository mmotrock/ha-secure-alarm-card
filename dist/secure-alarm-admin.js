/**
 * Secure Alarm Admin Panel
 * Admin interface for Secure Alarm System
 * 
 * Installation:
 * 1. Copy to /config/www/secure-alarm-admin.js
 * 2. Add to Lovelace resources:
 *    url: /local/secure-alarm-admin.js
 *    type: module
 */

class SecureAlarmAdmin extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._authenticated = false;
    this._pin = '';
    this._failedAttempts = 0;
    this._lockedUntil = null;
    this._lockoutKey = 'secure_alarm_admin_lockout';
    this._currentView = 'auth'; // auth, main, user-list, user-detail, user-add
    this._currentTab = 'users'; // users, devices, security, general
    this._selectedUser = null;
    this._users = [];
    this._editingUser = {};
    this._usersLoaded = false;
    this._lockoutTimer = null;
    
    // Load lockout state from localStorage
    this.loadLockoutState();
  }

  static getConfigElement() {
    return document.createElement('secure-alarm-admin-editor');
  }

  static getStubConfig() {
    return {
      entity: 'alarm_control_panel.secure_alarm'
    };
  }

  loadLockoutState() {
    try {
      const stored = localStorage.getItem(this._lockoutKey);
      if (stored) {
        const data = JSON.parse(stored);
        this._lockedUntil = data.lockedUntil ? new Date(data.lockedUntil) : null;
        this._failedAttempts = data.failedAttempts || 0;
        
        // If lockout time has passed, clear it immediately
        if (this._lockedUntil && new Date() >= this._lockedUntil) {
          console.log('Lockout expired on load, clearing');
          this._lockedUntil = null;
          this._failedAttempts = 0;
          this.saveLockoutState();
        }
        
        console.log('Loaded lockout state:', {
          lockedUntil: this._lockedUntil,
          failedAttempts: this._failedAttempts
        });
      }
    } catch (e) {
      console.error('Failed to load lockout state:', e);
    }
  }

  saveLockoutState() {
    try {
      localStorage.setItem(this._lockoutKey, JSON.stringify({
        lockedUntil: this._lockedUntil ? this._lockedUntil.toISOString() : null,
        failedAttempts: this._failedAttempts
      }));
    } catch (e) {
      console.error('Failed to save lockout state:', e);
    }
  }

  setConfig(config) {
    if (!config.entity) {
      throw new Error('Please define an entity');
    }
    this.config = config;
    this.render();
  }

  set hass(hass) {
    const oldHass = this._hass;
    this._hass = hass;
    
    // Only update entity reference if hass changed
    if (this.config && this.config.entity) {
      this.entity = hass.states[this.config.entity];
    }
    
    // Only load users once when first authenticated
    if (this.entity && this._authenticated && !this._usersLoaded) {
      this._usersLoaded = true;
      this.loadUsers().catch(err => {
        console.error('Failed to load users:', err);
      });
    }
    
    // Only render when:
    // 1. Not authenticated yet (showing auth screen)
    // 2. Locked out (showing lockout screen)
    // 3. First time hass is set
    if (!this._authenticated || this._lockedUntil || !oldHass) {
      this.render();
    }
  }

  getCardSize() {
    return 6;
  }

  async loadUsers() {
    // Call Home Assistant service to get users
    try {
      // Subscribe to the response event
      const users = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Timeout loading users'));
        }, 5000);
        
        const unsub = this._hass.connection.subscribeEvents((event) => {
          clearTimeout(timeout);
          unsub.then(u => u());
          resolve(event.data.users || []);
        }, 'secure_alarm_users_response');
        
        // Call the service
        this._hass.callService('secure_alarm', 'get_users', {});
      });
      
      this._users = users.map(u => ({
        ...u,
        is_admin: Boolean(u.is_admin),
        enabled: Boolean(u.enabled !== 0),
        has_separate_lock_pin: Boolean(u.has_separate_lock_pin),
        lock_pin_display: u.has_separate_lock_pin ? '••••••' : '',
        accessible_locks: u.accessible_locks || []
      }));
      
      console.log('Loaded users from database:', this._users);
    } catch (e) {
      console.error('Failed to load users:', e);
      // Use empty array on error
      this._users = [];
    }
  }

  render() {
    if (!this.entity) {
      console.warn('SecureAlarmAdmin: No entity found');
      return;
    }

    // Check if locked out - reset if time expired
    const now = new Date();
    if (this._lockedUntil && now < this._lockedUntil) {
      console.log('Still locked out');
      this.renderLockedOut();
      return;
    } else if (this._lockedUntil && now >= this._lockedUntil) {
      console.log('Lockout expired, resetting');
      this._lockedUntil = null;
      this._failedAttempts = 0;
      this.saveLockoutState();
    }

    try {
      console.log('SecureAlarmAdmin: Rendering', { 
        authenticated: this._authenticated, 
        view: this._currentView,
        usersCount: this._users.length,
        failedAttempts: this._failedAttempts,
        lockedUntil: this._lockedUntil
      });
      
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            display: block;
          }
          ha-card {
            padding: 0;
            overflow: hidden;
            max-height: 90vh;
            display: flex;
            flex-direction: column;
          }
          .admin-container {
            display: flex;
            flex-direction: column;
            height: 100%;
          }
          .admin-header {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 20px;
            position: relative;
          }
          .header-content {
            display: flex;
            align-items: center;
            justify-content: space-between;
          }
          .header-title {
            display: flex;
            align-items: center;
            gap: 12px;
          }
          .header-title svg {
            width: 28px;
            height: 28px;
          }
          .header-title h2 {
            margin: 0;
            font-size: 22px;
            font-weight: 600;
          }
          .close-btn {
            background: rgba(255, 255, 255, 0.2);
            border: none;
            border-radius: 8px;
            padding: 8px;
            cursor: pointer;
            color: white;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .close-btn:hover {
            background: rgba(255, 255, 255, 0.3);
          }
          .close-btn svg {
            width: 24px;
            height: 24px;
          }
          .tab-bar {
            display: flex;
            background: var(--card-background-color);
            border-bottom: 1px solid var(--divider-color);
            overflow-x: auto;
          }
          .tab {
            flex: 1;
            padding: 16px;
            border: none;
            background: none;
            color: var(--primary-text-color);
            font-size: 14px;
            font-weight: 500;
            cursor: pointer;
            border-bottom: 3px solid transparent;
            transition: all 0.2s;
            white-space: nowrap;
          }
          .tab:hover {
            background: var(--secondary-background-color);
          }
          .tab.active {
            color: #667eea;
            border-bottom-color: #667eea;
          }
          .admin-body {
            flex: 1;
            overflow-y: auto;
            padding: 20px;
          }
          .pin-auth {
            max-width: 400px;
            margin: 0 auto;
            padding: 40px 20px;
          }
          .pin-auth-landscape {
            max-width: none;
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 40px;
            align-items: center;
            padding: 40px;
          }
          @media (max-width: 768px) {
            .pin-auth-landscape {
              grid-template-columns: 1fr;
              gap: 20px;
            }
          }
          .pin-display {
            background: var(--secondary-background-color);
            border-radius: 16px;
            padding: 24px;
            margin-bottom: 24px;
            text-align: center;
          }
          .pin-label {
            font-size: 16px;
            color: var(--primary-text-color);
            margin-bottom: 12px;
            font-weight: 500;
          }
          .pin-sublabel {
            font-size: 12px;
            color: var(--disabled-text-color);
            margin-bottom: 16px;
          }
          .pin-dots {
            font-size: 36px;
            letter-spacing: 12px;
            color: var(--primary-text-color);
            min-height: 50px;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .pin-counter {
            font-size: 13px;
            color: var(--disabled-text-color);
            margin-top: 12px;
          }
          .attempts-warning {
            color: #ef4444;
            font-size: 13px;
            margin-top: 8px;
            font-weight: 500;
          }
          .keypad {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 12px;
            margin-bottom: 16px;
          }
          .key {
            background: var(--secondary-background-color);
            border: 2px solid var(--divider-color);
            border-radius: 12px;
            padding: 20px;
            font-size: 24px;
            font-weight: 600;
            color: var(--primary-text-color);
            cursor: pointer;
            transition: all 0.15s;
          }
          .key:hover {
            transform: scale(1.05);
            border-color: #667eea;
            background: var(--primary-background-color);
          }
          .key:active {
            transform: scale(0.95);
          }
          .key.clear {
            background: #dc2626;
            color: white;
            border-color: #dc2626;
          }
          .key.clear:hover {
            background: #b91c1c;
            border-color: #b91c1c;
          }
          .key.enter {
            background: #16a34a;
            color: white;
            border-color: #16a34a;
          }
          .key.enter:hover {
            background: #15803d;
            border-color: #15803d;
          }
          .key.enter:disabled {
            opacity: 0.5;
            cursor: not-allowed;
          }
          .user-list {
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .list-header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 16px;
          }
          .list-title {
            font-size: 20px;
            font-weight: 600;
            color: var(--primary-text-color);
          }
          .add-btn {
            background: #667eea;
            color: white;
            border: none;
            border-radius: 10px;
            padding: 10px 20px;
            font-size: 14px;
            font-weight: 500;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 8px;
            transition: all 0.2s;
          }
          .add-btn:hover {
            background: #5568d3;
            transform: translateY(-2px);
            box-shadow: 0 4px 12px rgba(102, 126, 234, 0.4);
          }
          .add-btn svg {
            width: 20px;
            height: 20px;
          }
          .user-card {
            background: var(--card-background-color);
            border: 1px solid var(--divider-color);
            border-radius: 12px;
            padding: 16px;
            cursor: pointer;
            transition: all 0.2s;
            display: flex;
            align-items: center;
            justify-content: space-between;
          }
          .user-card:hover {
            border-color: #667eea;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
            transform: translateY(-2px);
          }
          .user-info {
            display: flex;
            align-items: center;
            gap: 16px;
            flex: 1;
          }
          .user-avatar {
            width: 48px;
            height: 48px;
            border-radius: 50%;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            display: flex;
            align-items: center;
            justify-content: center;
            color: white;
            font-size: 20px;
            font-weight: 600;
          }
          .user-details {
            flex: 1;
          }
          .user-name {
            font-size: 16px;
            font-weight: 600;
            color: var(--primary-text-color);
            margin-bottom: 4px;
          }
          .user-meta {
            font-size: 13px;
            color: var(--secondary-text-color);
            display: flex;
            align-items: center;
            gap: 12px;
          }
          .admin-badge {
            background: #fbbf24;
            color: #78350f;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
          }
          .user-arrow {
            color: var(--disabled-text-color);
          }
          .user-arrow svg {
            width: 20px;
            height: 20px;
          }
          .user-detail {
            max-width: 600px;
            margin: 0 auto;
          }
          .back-btn {
            background: none;
            border: none;
            color: #667eea;
            font-size: 14px;
            font-weight: 500;
            cursor: pointer;
            display: flex;
            align-items: center;
            gap: 8px;
            margin-bottom: 20px;
            padding: 8px;
          }
          .back-btn:hover {
            background: var(--secondary-background-color);
            border-radius: 8px;
          }
          .back-btn svg {
            width: 20px;
            height: 20px;
          }
          .form-group {
            margin-bottom: 20px;
          }
          .form-label {
            display: block;
            font-size: 14px;
            font-weight: 500;
            color: var(--primary-text-color);
            margin-bottom: 8px;
          }
          .form-input {
            width: 100%;
            padding: 12px;
            border: 2px solid var(--divider-color);
            border-radius: 8px;
            background: var(--card-background-color);
            color: var(--primary-text-color);
            font-size: 14px;
            box-sizing: border-box;
          }
          .form-input:focus {
            outline: none;
            border-color: #667eea;
          }
          .form-toggle {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px;
            background: var(--secondary-background-color);
            border-radius: 8px;
          }
          .toggle-label {
            font-size: 14px;
            font-weight: 500;
            color: var(--primary-text-color);
          }
          .toggle-switch {
            position: relative;
            width: 48px;
            height: 28px;
            background: var(--divider-color);
            border-radius: 14px;
            cursor: pointer;
            transition: background 0.3s;
          }
          .toggle-switch.active {
            background: #667eea;
          }
          .toggle-knob {
            position: absolute;
            top: 2px;
            left: 2px;
            width: 24px;
            height: 24px;
            background: white;
            border-radius: 50%;
            transition: transform 0.3s;
          }
          .toggle-switch.active .toggle-knob {
            transform: translateX(20px);
          }
          .form-actions {
            display: flex;
            gap: 12px;
            margin-top: 32px;
          }
          .btn {
            flex: 1;
            padding: 14px;
            border: none;
            border-radius: 10px;
            font-size: 15px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.2s;
          }
          .btn-primary {
            background: #667eea;
            color: white;
          }
          .btn-primary:hover {
            background: #5568d3;
            transform: translateY(-2px);
            box-shadow: 0 4px 12px rgba(102, 126, 234, 0.4);
          }
          .btn-secondary {
            background: var(--secondary-background-color);
            color: var(--primary-text-color);
          }
          .btn-secondary:hover {
            background: var(--divider-color);
          }
          .btn-danger {
            background: #ef4444;
            color: white;
          }
          .btn-danger:hover {
            background: #dc2626;
          }
          .empty-state {
            text-align: center;
            padding: 60px 20px;
          }
          .empty-state svg {
            width: 64px;
            height: 64px;
            color: var(--disabled-text-color);
            margin-bottom: 16px;
          }
          .empty-state-title {
            font-size: 18px;
            font-weight: 600;
            color: var(--primary-text-color);
            margin-bottom: 8px;
          }
          .empty-state-text {
            font-size: 14px;
            color: var(--secondary-text-color);
          }
          .locked-out {
            text-align: center;
            padding: 60px 20px;
          }
          .locked-icon {
            width: 80px;
            height: 80px;
            margin: 0 auto 24px;
            color: #ef4444;
          }
          .locked-title {
            font-size: 24px;
            font-weight: 700;
            color: #ef4444;
            margin-bottom: 12px;
          }
          .locked-text {
            font-size: 16px;
            color: var(--secondary-text-color);
            margin-bottom: 8px;
          }
          .locked-timer {
            font-size: 32px;
            font-weight: 700;
            color: var(--primary-text-color);
            margin: 20px 0;
          }
          .user-actions {
            display: flex;
            align-items: center;
            gap: 12px;
          }
          .disabled-avatar {
            opacity: 0.5;
            background: linear-gradient(135deg, #6b7280 0%, #4b5563 100%);
          }
          .disabled-text {
            opacity: 0.6;
          }
          .disabled-badge {
            background: #ef4444;
            color: white;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
          }
          .lock-access-section {
            margin-top: 24px;
            padding: 16px;
            background: var(--secondary-background-color);
            border-radius: 12px;
          }
          .lock-access-title {
            font-size: 14px;
            font-weight: 600;
            color: var(--primary-text-color);
            margin-bottom: 12px;
          }
          .lock-item {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px;
            background: var(--card-background-color);
            border-radius: 8px;
            margin-bottom: 8px;
          }
          .lock-item-name {
            font-size: 14px;
            color: var(--primary-text-color);
          }
        </style>
        ${this.renderContent()}
      `;

      this.attachEventListeners();
    } catch (error) {
      console.error('Error rendering admin panel:', error);
      console.error('Stack trace:', error.stack);
      this.shadowRoot.innerHTML = `
        <ha-card>
          <div style="padding: 20px; color: var(--error-color);">
            <h3>Error Loading Admin Panel</h3>
            <p>${error.message}</p>
            <pre style="font-size: 11px; overflow: auto; background: var(--secondary-background-color); padding: 8px; border-radius: 4px; margin-top: 8px;">${error.stack}</pre>
            <button style="padding: 8px 16px; margin-top: 12px; background: var(--primary-color); color: white; border: none; border-radius: 4px; cursor: pointer;" onclick="location.reload()">Reload Page</button>
          </div>
        </ha-card>
      `;
    }
  }

  renderContent() {
    if (this._lockedUntil && new Date() < this._lockedUntil) {
      return this.renderLockedOut();
    }

    if (!this._authenticated) {
      return this.renderAuth();
    }

    return `
      <ha-card>
        <div class="admin-container">
          ${this.renderHeader()}
          ${this.renderTabs()}
          <div class="admin-body">
            ${this.renderBody()}
          </div>
        </div>
      </ha-card>
    `;
  }

  renderHeader() {
    return `
      <div class="admin-header">
        <div class="header-content">
          <div class="header-title">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/>
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/>
            </svg>
            <h2>Admin Panel</h2>
          </div>
          <button class="close-btn" data-action="close">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
            </svg>
          </button>
        </div>
      </div>
    `;
  }

  renderTabs() {
    const tabs = [
      { id: 'users', label: 'Users' },
      { id: 'devices', label: 'Devices' },
      { id: 'security', label: 'Security' },
      { id: 'general', label: 'General' }
    ];

    return `
      <div class="tab-bar">
        ${tabs.map(tab => `
          <button class="tab ${this._currentTab === tab.id ? 'active' : ''}" 
                  data-action="switch-tab" 
                  data-tab="${tab.id}">
            ${tab.label}
          </button>
        `).join('')}
      </div>
    `;
  }

  renderBody() {
    if (this._currentView === 'user-list') {
      return this.renderUserList();
    } else if (this._currentView === 'user-detail') {
      return this.renderUserDetail();
    } else if (this._currentView === 'user-add') {
      return this.renderUserAdd();
    }

    // Default main view based on tab
    switch (this._currentTab) {
      case 'users':
        return this.renderUserList();
      case 'devices':
        return this.renderDevicesTab();
      case 'security':
        return this.renderSecurityTab();
      case 'general':
        return this.renderGeneralTab();
      default:
        return this.renderUserList();
    }
  }

  renderAuth() {
    const pinDots = '●'.repeat(this._pin.length) || '●●●●●●';
    const remainingAttempts = 5 - this._failedAttempts;

    return `
      <ha-card>
        <div class="admin-container">
          ${this.renderHeader()}
          <div class="admin-body">
            <div class="pin-auth pin-auth-landscape">
              <div class="pin-display">
                <div class="pin-label">Admin Authentication</div>
                <div class="pin-sublabel">Enter your admin PIN to continue</div>
                <div class="pin-dots">${pinDots}</div>
                <div class="pin-counter">${this._pin.length}/8 digits</div>
                ${this._failedAttempts > 0 ? `
                  <div class="attempts-warning">
                    ${remainingAttempts} attempt${remainingAttempts !== 1 ? 's' : ''} remaining
                  </div>
                ` : ''}
              </div>
              <div class="keypad">
                ${[1,2,3,4,5,6,7,8,9].map(n => `
                  <button class="key" data-action="auth-number" data-value="${n}">${n}</button>
                `).join('')}
                <button class="key clear" data-action="auth-clear">✕</button>
                <button class="key" data-action="auth-number" data-value="0">0</button>
                <button class="key enter" data-action="auth-submit" ${this._pin.length < 6 ? 'disabled' : ''}>✓</button>
              </div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  renderLockedOut() {
    const timeRemaining = Math.ceil((this._lockedUntil - new Date()) / 1000);
    const minutes = Math.floor(timeRemaining / 60);
    const seconds = timeRemaining % 60;

    return `
      <ha-card>
        <div class="admin-container">
          ${this.renderHeader()}
          <div class="admin-body">
            <div class="locked-out">
              <svg class="locked-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
              </svg>
              <div class="locked-title">Access Locked</div>
              <div class="locked-text">Too many failed attempts</div>
              <div class="locked-text">Please wait before trying again</div>
              <div class="locked-timer">${minutes}:${seconds.toString().padStart(2, '0')}</div>
            </div>
          </div>
        </div>
      </ha-card>
    `;
  }

  renderUserList() {
    return `
      <div class="user-list">
        <div class="list-header">
          <div class="list-title">Users</div>
          <button class="add-btn" data-action="add-user">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"/>
            </svg>
            Add User
          </button>
        </div>
        ${this._users.length === 0 ? `
          <div class="empty-state">
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z"/>
            </svg>
            <div class="empty-state-title">No Users</div>
            <div class="empty-state-text">Add your first user to get started</div>
          </div>
        ` : this._users.map(user => this.renderUserCard(user)).join('')}
      </div>
    `;
  }

  renderUserCard(user) {
    const initials = user.name.split(' ').map(n => n[0]).join('').toUpperCase();
    return `
      <div class="user-card" ${user.enabled ? `data-action="select-user" data-user-id="${user.id}"` : ''}>
        <div class="user-info">
          <div class="user-avatar ${!user.enabled ? 'disabled-avatar' : ''}">${initials}</div>
          <div class="user-details">
            <div class="user-name ${!user.enabled ? 'disabled-text' : ''}">${user.name}</div>
            <div class="user-meta">
              ${user.is_admin ? '<span class="admin-badge">Admin</span>' : ''}
              ${user.phone ? `<span>${user.phone}</span>` : ''}
              ${!user.enabled ? '<span class="disabled-badge">Disabled</span>' : ''}
            </div>
          </div>
        </div>
        <div class="user-actions">
          <div class="form-toggle" data-action="toggle-user-enabled" data-user-id="${user.id}" onclick="event.stopPropagation()">
            <div class="toggle-switch ${user.enabled ? 'active' : ''}" data-field="enabled">
              <div class="toggle-knob"></div>
            </div>
          </div>
          ${user.enabled ? `
            <div class="user-arrow">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5l7 7-7 7"/>
              </svg>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  renderUserDetail() {
    const user = this._selectedUser;
    if (!user) return '';

    return `
      <div class="user-detail">
        <button class="back-btn" data-action="back-to-list">
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/>
          </svg>
          Back to Users
        </button>

        <div class="form-group">
          <label class="form-label">Name</label>
          <input type="text" class="form-input" data-field="name" value="${user.name || ''}" placeholder="Enter user name">
        </div>

        <div class="form-group">
          <label class="form-label">PIN (6-8 digits)</label>
          <input type="password" class="form-input" data-field="pin" value="" placeholder="Enter new PIN or leave blank to keep current">
          <div style="font-size: 12px; color: var(--secondary-text-color); margin-top: 4px;">Leave blank to keep existing PIN</div>
        </div>

        <div class="form-group">
          <label class="form-label">Phone Number</label>
          <input type="tel" class="form-input" data-field="phone" value="${user.phone || ''}" placeholder="+1234567890">
        </div>

        <div class="form-group">
          <label class="form-label">Email</label>
          <input type="email" class="form-input" data-field="email" value="${user.email || ''}" placeholder="user@example.com">
        </div>

        <div class="form-group">
          <div class="form-toggle" data-action="toggle-admin">
            <span class="toggle-label">Administrator</span>
            <div class="toggle-switch ${user.is_admin ? 'active' : ''}" data-field="is_admin">
              <div class="toggle-knob"></div>
            </div>
          </div>
        </div>

        <div class="form-group">
          <div class="form-toggle" data-action="toggle-separate-lock-pin">
            <span class="toggle-label">Separate PIN for Locks</span>
            <div class="toggle-switch ${user.has_separate_lock_pin ? 'active' : ''}" data-field="has_separate_lock_pin">
              <div class="toggle-knob"></div>
            </div>
          </div>
        </div>

        ${user.has_separate_lock_pin ? `
          <div class="form-group">
            <label class="form-label">Lock PIN (6-8 digits)</label>
            <input type="password" class="form-input" data-field="lock_pin" value="" placeholder="Enter new lock PIN to change">
            <div style="font-size: 12px; color: var(--secondary-text-color); margin-top: 4px;">
              ${user.lock_pin_display ? 'Lock PIN is set. Enter new PIN to change it.' : 'No lock PIN set yet'}
            </div>
          </div>
        ` : ''}

        <div class="lock-access-section">
          <div class="lock-access-title">Determine which locks the user can access</div>
          ${this.renderLockAccessList(user)}
        </div>

        <div class="form-actions">
          <button class="btn btn-secondary" data-action="back-to-list">Cancel</button>
          <button class="btn btn-danger" data-action="delete-user" data-user-id="${user.id}">Delete User</button>
          <button class="btn btn-primary" data-action="save-user" data-user-id="${user.id}">Save Changes</button>
        </div>
      </div>
    `;
  }

  renderLockAccessList(user) {
    // Get all lock entities
    const locks = Object.keys(this._hass.states)
      .filter(id => id.startsWith('lock.') || id.startsWith('cover.'))
      .map(id => ({
        entity_id: id,
        name: this._hass.states[id].attributes.friendly_name || id,
        type: id.startsWith('lock.') ? 'lock' : 'garage'
      }));

    if (locks.length === 0) {
      return `<div style="color: var(--secondary-text-color); font-size: 13px;">No locks or garage doors found in your system.</div>`;
    }

    return locks.map(lock => {
      const hasAccess = user.accessible_locks && user.accessible_locks.includes(lock.entity_id);
      return `
        <div class="lock-item">
          <div class="lock-item-name">${lock.name}</div>
          <div class="form-toggle" data-action="toggle-lock-access" data-lock="${lock.entity_id}">
            <div class="toggle-switch ${hasAccess ? 'active' : ''}" data-field="lock-access">
              <div class="toggle-knob"></div>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  renderUserAdd() {
    return `
      <div class="user-detail">
        <button class="back-btn" data-action="back-to-list">
          <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/>
          </svg>
          Back to Users
        </button>

        <div class="form-group">
          <label class="form-label">Name *</label>
          <input type="text" class="form-input" data-field="name" value="${this._editingUser.name || ''}" placeholder="Enter user name">
        </div>

        <div class="form-group">
          <label class="form-label">PIN (6-8 digits) *</label>
          <input type="password" class="form-input" data-field="pin" value="${this._editingUser.pin || ''}" placeholder="Enter PIN">
        </div>

        <div class="form-group">
          <label class="form-label">Phone Number</label>
          <input type="tel" class="form-input" data-field="phone" value="${this._editingUser.phone || ''}" placeholder="+1234567890">
        </div>

        <div class="form-group">
          <label class="form-label">Email</label>
          <input type="email" class="form-input" data-field="email" value="${this._editingUser.email || ''}" placeholder="user@example.com">
        </div>

        <div class="form-group">
          <div class="form-toggle" data-action="toggle-admin">
            <span class="toggle-label">Administrator</span>
            <div class="toggle-switch ${this._editingUser.is_admin ? 'active' : ''}" data-field="is_admin">
              <div class="toggle-knob"></div>
            </div>
          </div>
        </div>

        <div class="form-group">
          <div class="form-toggle" data-action="toggle-separate-lock-pin">
            <span class="toggle-label">Separate PIN for Locks</span>
            <div class="toggle-switch ${this._editingUser.has_separate_lock_pin ? 'active' : ''}" data-field="has_separate_lock_pin">
              <div class="toggle-knob"></div>
            </div>
          </div>
        </div>

        ${this._editingUser.has_separate_lock_pin ? `
          <div class="form-group">
            <label class="form-label">Lock PIN (6-8 digits) *</label>
            <input type="password" class="form-input" data-field="lock_pin" value="${this._editingUser.lock_pin || ''}" placeholder="Enter lock PIN">
          </div>
        ` : ''}

        <div class="form-actions">
          <button class="btn btn-secondary" data-action="back-to-list">Cancel</button>
          <button class="btn btn-primary" data-action="create-user">Create User</button>
        </div>
      </div>
    `;
  }

  renderDevicesTab() {
    return `
      <div class="empty-state">
        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/>
        </svg>
        <div class="empty-state-title">Devices Coming Soon</div>
        <div class="empty-state-text">Device management will be available in a future update</div>
      </div>
    `;
  }

  renderSecurityTab() {
    return `
      <div class="empty-state">
        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/>
        </svg>
        <div class="empty-state-title">Security Settings Coming Soon</div>
        <div class="empty-state-text">Security settings will be available in a future update</div>
      </div>
    `;
  }

  renderGeneralTab() {
    return `
      <div class="empty-state">
        <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4"/>
        </svg>
        <div class="empty-state-title">General Settings Coming Soon</div>
        <div class="empty-state-text">General settings will be available in a future update</div>
      </div>
    `;
  }

  attachEventListeners() {
    // Auth keypad
    this.shadowRoot.querySelectorAll('[data-action="auth-number"]').forEach(el => {
      el.addEventListener('click', () => {
        if (this._pin.length < 8) {
          this._pin += el.dataset.value;
          this.render();
        }
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="auth-clear"]').forEach(el => {
      el.addEventListener('click', () => {
        this._pin = '';
        this.render();
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="auth-submit"]').forEach(el => {
      el.addEventListener('click', () => {
        if (this._pin.length >= 6) {
          this.authenticateAdmin();
        }
      });
    });

    // Close button
    this.shadowRoot.querySelectorAll('[data-action="close"]').forEach(el => {
      el.addEventListener('click', () => {
        // Reset authentication when closing admin panel
        this._authenticated = false;
        this._pin = '';
        this._currentView = 'auth';
        this.dispatchEvent(new CustomEvent('close-admin'));
      });
    });

    // Tab switching
    this.shadowRoot.querySelectorAll('[data-action="switch-tab"]').forEach(el => {
      el.addEventListener('click', () => {
        this._currentTab = el.dataset.tab;
        this._currentView = 'main';
        this.render();
      });
    });

    // User list actions
    this.shadowRoot.querySelectorAll('[data-action="add-user"]').forEach(el => {
      el.addEventListener('click', () => {
        this._currentView = 'user-add';
        this._editingUser = {
          is_admin: false,
          has_separate_lock_pin: false
        };
        this.render();
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="select-user"]').forEach(el => {
      el.addEventListener('click', () => {
        const userId = parseInt(el.dataset.userId);
        this._selectedUser = this._users.find(u => u.id === userId);
        this._currentView = 'user-detail';
        this.render();
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="back-to-list"]').forEach(el => {
      el.addEventListener('click', () => {
        this._currentView = 'user-list';
        this._selectedUser = null;
        this._editingUser = {};
        this.render();
      });
    });

    // Toggle switches
    this.shadowRoot.querySelectorAll('[data-action="toggle-admin"]').forEach(el => {
      el.addEventListener('click', (e) => {
        const toggle = e.currentTarget.querySelector('.toggle-switch');
        const isActive = toggle.classList.contains('active');
        
        if (this._currentView === 'user-detail') {
          this._selectedUser.is_admin = !isActive;
        } else if (this._currentView === 'user-add') {
          this._editingUser.is_admin = !isActive;
        }
        this.render();
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="toggle-separate-lock-pin"]').forEach(el => {
      el.addEventListener('click', (e) => {
        const toggle = e.currentTarget.querySelector('.toggle-switch');
        const isActive = toggle.classList.contains('active');
        
        if (this._currentView === 'user-detail') {
          this._selectedUser.has_separate_lock_pin = !isActive;
        } else if (this._currentView === 'user-add') {
          this._editingUser.has_separate_lock_pin = !isActive;
        }
        this.render();
      });
    });

    // Form inputs - track changes WITHOUT re-rendering
    this.shadowRoot.querySelectorAll('.form-input').forEach(el => {
      el.addEventListener('input', (e) => {
        const field = e.target.dataset.field;
        const value = e.target.value;
        
        if (this._currentView === 'user-detail' && this._selectedUser) {
          this._selectedUser[field] = value;
        } else if (this._currentView === 'user-add') {
          this._editingUser[field] = value;
        }
        // Don't render on every keystroke!
      });
    });

    // Save/Delete actions
    this.shadowRoot.querySelectorAll('[data-action="save-user"]').forEach(el => {
      el.addEventListener('click', () => {
        this.saveUser();
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="delete-user"]').forEach(el => {
      el.addEventListener('click', () => {
        const userId = parseInt(el.dataset.userId);
        this.deleteUser(userId);
      });
    });

    this.shadowRoot.querySelectorAll('[data-action="create-user"]').forEach(el => {
      el.addEventListener('click', () => {
        this.createUser();
      });
    });

    // Toggle user enabled/disabled
    this.shadowRoot.querySelectorAll('[data-action="toggle-user-enabled"]').forEach(el => {
      el.addEventListener('click', async (e) => {
        e.stopPropagation();
        const userId = parseInt(el.dataset.userId);
        const user = this._users.find(u => u.id === userId);
        
        if (user) {
          try {
            await this._hass.callService('secure_alarm', 'toggle_user_enabled', {
              user_id: userId,
              enabled: !user.enabled,
              admin_pin: '123456' // Should get this from authentication
            });
            
            user.enabled = !user.enabled;
            this.render();
          } catch (e) {
            console.error('Failed to toggle user:', e);
          }
        }
      });
    });

    // Toggle lock access
    this.shadowRoot.querySelectorAll('[data-action="toggle-lock-access"]').forEach(el => {
      el.addEventListener('click', async (e) => {
        const lockEntityId = el.dataset.lock;
        const toggle = e.currentTarget.querySelector('.toggle-switch');
        const hasAccess = toggle.classList.contains('active');
        
        if (this._selectedUser) {
          try {
            await this._hass.callService('secure_alarm', 'set_user_lock_access', {
              user_id: this._selectedUser.id,
              lock_entity_id: lockEntityId,
              can_access: !hasAccess,
              admin_pin: '123456' // Should get this from authentication
            });
            
            if (!hasAccess) {
              if (!this._selectedUser.accessible_locks) {
                this._selectedUser.accessible_locks = [];
              }
              this._selectedUser.accessible_locks.push(lockEntityId);
            } else {
              this._selectedUser.accessible_locks = this._selectedUser.accessible_locks.filter(id => id !== lockEntityId);
            }
            
            this.render();
          } catch (e) {
            console.error('Failed to set lock access:', e);
          }
        }
      });
    });

    // Update lockout timer if locked
    if (this._lockedUntil && new Date() < this._lockedUntil) {
      // Clear existing timer
      if (this._lockoutTimer) {
        clearTimeout(this._lockoutTimer);
      }
      // Set new timer to update every second
      this._lockoutTimer = setTimeout(() => this.render(), 1000);
    }
  }

  disconnectedCallback() {
    // Clean up timer when element is removed
    if (this._lockoutTimer) {
      clearTimeout(this._lockoutTimer);
      this._lockoutTimer = null;
    }
  }

  async authenticateAdmin() {
    try {
      console.log('Authenticating admin, PIN length:', this._pin.length);
      
      // Set up event listener FIRST
      const authPromise = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          console.error('Authentication timeout');
          reject(new Error('Authentication timeout'));
        }, 10000);
        
        const handleEvent = (event) => {
          console.log('Received auth result event:', event.data);
          clearTimeout(timeout);
          this._hass.connection.removeEventListener('secure_alarm_auth_result', handleEvent);
          resolve(event.data);
        };
        
        // Subscribe to event
        this._hass.connection.subscribeEvents(handleEvent, 'secure_alarm_auth_result');
      });
      
      // Now call the service
      console.log('Calling authenticate_admin service...');
      await this._hass.callService('secure_alarm', 'authenticate_admin', {
        pin: this._pin
      });
      
      // Wait for the event
      const authResult = await authPromise;
      console.log('Auth result:', authResult);

      if (authResult && authResult.success && authResult.is_admin) {
        console.log('✓ Authentication successful:', authResult.user_name);
        this._authenticated = true;
        this._usersLoaded = false;
        this._failedAttempts = 0;
        this._lockedUntil = null;
        this._pin = '';
        this._currentView = 'user-list';
        this.saveLockoutState();
        
        await this.loadUsers();
        this.render();
      } else {
        console.log('✗ Authentication failed');
        this._failedAttempts++;
        this._pin = '';
        
        if (this._failedAttempts >= 5) {
          this._lockedUntil = new Date(Date.now() + 5 * 60 * 1000);
        }
        
        this.saveLockoutState();
        this.render();
      }
    } catch (e) {
      console.error('Authentication error:', e);
      this._failedAttempts++;
      this._pin = '';
      
      if (this._failedAttempts >= 5) {
        this._lockedUntil = new Date(Date.now() + 5 * 60 * 1000);
      }
      
      this.saveLockoutState();
      this.render();
    }
  }

  async saveUser() {
    if (!this._selectedUser) return;

    try {
      // Prepare data for service call
      const userData = {
        user_id: this._selectedUser.id,
        name: this._selectedUser.name,
        phone: this._selectedUser.phone,
        email: this._selectedUser.email,
        is_admin: this._selectedUser.is_admin,
        has_separate_lock_pin: this._selectedUser.has_separate_lock_pin,
        admin_pin: '123456' // This should be the current admin's PIN
      };

      // Only include PIN if it was changed
      if (this._selectedUser.pin) {
        userData.pin = this._selectedUser.pin;
      }

      // Only include lock PIN if separate lock PIN is enabled and was entered
      if (this._selectedUser.has_separate_lock_pin && this._selectedUser.lock_pin) {
        userData.lock_pin = this._selectedUser.lock_pin;
      }

      // Call Home Assistant service
      await this._hass.callService('secure_alarm', 'update_user', userData);

      // Update local users list
      const index = this._users.findIndex(u => u.id === this._selectedUser.id);
      if (index !== -1) {
        this._users[index] = {...this._selectedUser};
      }

      // Go back to list
      this._currentView = 'user-list';
      this._selectedUser = null;
      this.render();

      // Show success notification
      this.showNotification('User updated successfully', 'success');
    } catch (e) {
      console.error('Failed to save user:', e);
      this.showNotification('Failed to save user', 'error');
    }
  }

  async deleteUser(userId) {
    if (!confirm('Are you sure you want to delete this user?')) {
      return;
    }

    try {
      await this._hass.callService('secure_alarm', 'remove_user', {
        user_id: userId,
        admin_pin: '123456' // This should be the current admin's PIN
      });

      // Remove from local list
      this._users = this._users.filter(u => u.id !== userId);

      // Go back to list
      this._currentView = 'user-list';
      this._selectedUser = null;
      this.render();

      this.showNotification('User deleted successfully', 'success');
    } catch (e) {
      console.error('Failed to delete user:', e);
      this.showNotification('Failed to delete user', 'error');
    }
  }

  async createUser() {
    // Validate required fields
    if (!this._editingUser.name || !this._editingUser.pin) {
      this.showNotification('Name and PIN are required', 'error');
      return;
    }

    if (this._editingUser.pin.length < 6 || this._editingUser.pin.length > 8) {
      this.showNotification('PIN must be 6-8 digits', 'error');
      return;
    }

    if (this._editingUser.has_separate_lock_pin && !this._editingUser.lock_pin) {
      this.showNotification('Lock PIN is required when enabled', 'error');
      return;
    }

    if (this._editingUser.has_separate_lock_pin && this._editingUser.lock_pin && 
        (this._editingUser.lock_pin.length < 6 || this._editingUser.lock_pin.length > 8)) {
      this.showNotification('Lock PIN must be 6-8 digits', 'error');
      return;
    }

    try {
      console.log('Creating user with data:', {
        name: this._editingUser.name,
        has_phone: !!this._editingUser.phone,
        has_email: !!this._editingUser.email,
        is_admin: this._editingUser.is_admin,
        has_separate_lock_pin: this._editingUser.has_separate_lock_pin,
        has_lock_pin: !!this._editingUser.lock_pin
      });

      const userData = {
        name: this._editingUser.name,
        pin: this._editingUser.pin,
        admin_pin: '123456', // This should be the current admin's PIN
        is_admin: this._editingUser.is_admin || false,
        is_duress: false
      };

      // Add optional fields only if they have values
      if (this._editingUser.phone && this._editingUser.phone.trim()) {
        userData.phone = this._editingUser.phone.trim();
      }
      
      if (this._editingUser.email && this._editingUser.email.trim()) {
        userData.email = this._editingUser.email.trim();
      }
      
      if (this._editingUser.has_separate_lock_pin) {
        userData.has_separate_lock_pin = true;
        if (this._editingUser.lock_pin) {
          userData.lock_pin = this._editingUser.lock_pin;
        }
      } else {
        userData.has_separate_lock_pin = false;
      }

      console.log('Calling add_user service with:', userData);

      await this._hass.callService('secure_alarm', 'add_user', userData);

      // Reload users from database
      this._usersLoaded = false;
      await this.loadUsers();

      // Go back to list
      this._currentView = 'user-list';
      this._editingUser = {};
      this.render();

      this.showNotification('User created successfully', 'success');
    } catch (e) {
      console.error('Failed to create user:', e);
      this.showNotification(`Failed to create user: ${e.message}`, 'error');
    }
  }

  showNotification(message, type = 'info') {
    // Use Home Assistant's notification system
    this._hass.callService('persistent_notification', 'create', {
      title: 'Secure Alarm Admin',
      message: message,
      notification_id: `secure_alarm_${Date.now()}`
    });
  }
}

customElements.define('secure-alarm-admin', SecureAlarmAdmin);

// Visual Editor for Admin Panel
class SecureAlarmAdminEditor extends HTMLElement {
  setConfig(config) {
    this._config = config;
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' });
    }
    this.render();
  }

  set hass(hass) {
    this._hass = hass;
  }

  render() {
    this.shadowRoot.innerHTML = `
      <style>
        .card-config {
          padding: 16px;
        }
        .option {
          margin-bottom: 16px;
        }
        .option label {
          display: block;
          margin-bottom: 8px;
          font-weight: 500;
          color: var(--primary-text-color);
        }
        .option input,
        .option select {
          width: 100%;
          padding: 8px;
          border: 1px solid var(--divider-color);
          border-radius: 4px;
          background: var(--card-background-color);
          color: var(--primary-text-color);
          font-size: 14px;
          box-sizing: border-box;
        }
        .option input:focus,
        .option select:focus {
          outline: none;
          border-color: #667eea;
        }
        .help-text {
          font-size: 12px;
          color: var(--secondary-text-color);
          margin-top: 4px;
        }
      </style>
      <div class="card-config">
        <div class="option">
          <label for="entity">Alarm Entity (Required)</label>
          <input
            type="text"
            id="entity"
            value="${this._config.entity || ''}"
            placeholder="alarm_control_panel.secure_alarm"
          />
          <div class="help-text">Select your secure alarm control panel entity</div>
        </div>
      </div>
    `;

    this.shadowRoot.getElementById('entity').addEventListener('input', (e) => {
      this._config = { ...this._config, entity: e.target.value };
      this.dispatchEvent(new CustomEvent('config-changed', {
        detail: { config: this._config },
        bubbles: true,
        composed: true
      }));
    });
  }
}

customElements.define('secure-alarm-admin-editor', SecureAlarmAdminEditor);

window.customCards = window.customCards || [];
window.customCards.push({
  type: 'secure-alarm-admin',
  name: 'Secure Alarm Admin Panel',
  description: 'Administrative interface for Secure Alarm System',
  preview: true,
  documentationURL: 'https://github.com/mmotrock/ha-secure-alarm'
});