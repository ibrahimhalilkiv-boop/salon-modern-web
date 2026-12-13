(function () {
  'use strict';

  var app = document.getElementById('app');
  var drawer = document.querySelector('#drawerLayer .drawer');
  if (!app || !drawer) return;

  var logo = 'brand-app-icon.svg';
  var brand = 'brand-logo-horizontal-dark.svg';
  var installPrompt = null;
  var lastUpdateCheck = 0;
  var updateCheckInFlight = false;
  var names = {
    home: 'Bugün', calendar: 'Takvim', finance: 'Kasa', customers: 'Müşteriler',
    managedAppointments: 'Randevular', appointments: 'Randevular', statistics: 'İstatistikler',
    team: 'Çalışanlar', admin: 'Yönetim', salonAssistant: 'MORİ',
    recoveryCenter: 'Müşteri takibi', debts: 'Borçlar', messages: 'Mesajlar',
    employeePerformance: 'Çalışan Performansı', staffPerformance: 'Çalışan Performansı',
    managementStaff: 'Çalışanlar', managementSettings: 'Ayarlar',
    managementReports: 'Raporlar', managementNotifications: 'Bildirimler'
  };

  function isManager() {
    return typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'yonetici';
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || !!navigator.standalone;
  }

  function currentPage() {
    return app.querySelector('.page.active')?.id || 'home';
  }

  function replaceBrand() {
    var authBrand = document.querySelector('.auth-brand');
    var drawerBrand = drawer.querySelector('.drawer-brand');
    if (authBrand && !authBrand.dataset.salonNewBrand) {
      authBrand.replaceChildren();
      var authImage = document.createElement('img');
      authImage.src = 'brand-logo-horizontal-light.svg';
      authImage.alt = 'Salon Modern';
      authBrand.appendChild(authImage);
      authBrand.dataset.salonNewBrand = '1';
    }
    if (drawerBrand && !drawerBrand.dataset.salonNewBrand) {
      drawerBrand.replaceChildren();
      var drawerImage = document.createElement('img');
      drawerImage.src = brand;
      drawerImage.alt = 'Salon Modern';
      drawerBrand.appendChild(drawerImage);
      drawerBrand.dataset.salonNewBrand = '1';
    }
  }

  var bar = document.createElement('header');
  bar.className = 'salon-shell-bar';
  bar.innerHTML = '<button class="salon-shell-menu" type="button" aria-label="Menüyü aç">☰</button>' +
    '<div class="salon-shell-logo"><img src="' + logo + '" alt=""><span>Salon Modern</span></div>' +
    '<span class="salon-shell-title"></span><div class="salon-shell-actions">' +
    '<span class="salon-shell-connection" role="status" aria-label="Çevrimiçi"></span>' +
    '<button class="salon-shell-install" type="button" hidden>Uygulamayı yükle</button></div>';
  app.insertBefore(bar, app.firstChild);
  bar.querySelector('.salon-shell-menu').addEventListener('click', function () {
    if (typeof toggleDrawer === 'function') toggleDrawer();
  });

  var bottom = document.createElement('nav');
  bottom.className = 'salon-shell-bottom';
  bottom.setAttribute('aria-label', 'Ana gezinme');
  app.appendChild(bottom);

  var installButton = bar.querySelector('.salon-shell-install');
  var connection = bar.querySelector('.salon-shell-connection');
  var navManager = [
    ['employeePerformance', 'Çalışan Performansı', '▥'], ['calendar', 'Takvim', '▤'],
    ['finance', 'Kasa', '₺'], ['customers', 'Müşteriler', '♙']
  ];
  var navStaff = [
    ['staffPerformance', 'Çalışan Performansı', '▥'], ['calendar', 'Takvim', '▤'],
    ['salonAssistant', 'MORİ', '✦'], ['admin', 'Hesabım', '♙']
  ];

  function navigate(id) {
    if (id === 'staffPerformance' && typeof window.openSalonStaffPerformance === 'function') {
      window.openSalonStaffPerformance();
    } else if (typeof window.showPage === 'function') window.showPage(id);
    refresh();
  }

  function renderBottom() {
    var entries = isManager() ? navManager : navStaff;
    var signature = isManager() ? 'manager' : 'staff';
    if (bottom.dataset.role !== signature) {
      bottom.replaceChildren();
      entries.forEach(function (entry) {
        var button = document.createElement('button');
        button.type = 'button';
        button.dataset.target = entry[0];
        button.innerHTML = '<span class="salon-nav-icon" aria-hidden="true"></span><span></span>';
        button.querySelector('.salon-nav-icon').textContent = entry[2];
        button.querySelector('span:last-child').textContent = entry[1];
        button.addEventListener('click', function () { navigate(entry[0]); });
        bottom.appendChild(button);
      });
      bottom.dataset.role = signature;
    }
    var active = currentPage();
    bottom.querySelectorAll('button').forEach(function (button) {
      var selected = button.dataset.target === active || (active === 'managedAppointments' && button.dataset.target === 'calendar');
      button.classList.toggle('is-active', selected);
      if (selected) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  }

  function refresh() {
    var active = !app.classList.contains('hidden');
    document.body.classList.toggle('salon-shell-active', active);
    if (!active) return;
    replaceBrand();
    var page = currentPage();
    bar.querySelector('.salon-shell-title').textContent = names[page] || app.querySelector('.page.active .page-title')?.textContent || 'Salon Modern';
    drawer.querySelectorAll('.menu-item').forEach(function (button) {
      var match = button.getAttribute('onclick')?.match(/drawerPage\('([^']+)'\)/);
      button.classList.toggle('salon-active', !!match && match[1] === page);
    });
    renderBottom();
  }

  function updateConnection() {
    var online = navigator.onLine !== false;
    connection.classList.toggle('is-offline', !online);
    connection.setAttribute('aria-label', online ? 'İnternet bağlantısı var' : 'İnternet bağlantısı yok');
    connection.title = online ? 'İnternet bağlantısı var' : 'İnternet bağlantısı yok';
    if (online) checkForUpdate();
  }

  async function checkForUpdate() {
    if (!('serviceWorker' in navigator) || navigator.onLine === false) return;
    if (updateCheckInFlight || Date.now() - lastUpdateCheck < 15 * 60 * 1000) return;
    updateCheckInFlight = true;
    lastUpdateCheck = Date.now();
    try {
      var registration = await navigator.serviceWorker.getRegistration('./');
      if (registration) await registration.update();
    } catch (error) {
      console.warn('[Salon PWA] Güncelleme kontrolü yapılamadı', error);
    } finally {
      updateCheckInFlight = false;
    }
  }

  function updateInstallButton() {
    var ios = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    installButton.hidden = isStandalone() || !(installPrompt || ios);
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    installPrompt = event;
    updateInstallButton();
  });
  window.addEventListener('appinstalled', function () {
    installPrompt = null;
    updateInstallButton();
  });
  installButton.addEventListener('click', async function () {
    if (installPrompt) {
      var prompt = installPrompt;
      installPrompt = null;
      updateInstallButton();
      await prompt.prompt();
      return;
    }
    if (typeof showAppToast === 'function') showAppToast('Ana ekrana ekle', 'Safari paylaş menüsünden “Ana Ekrana Ekle” seçeneğini kullanın.');
  });

  var previousShowPage = window.showPage;
  if (typeof previousShowPage === 'function') {
    window.showPage = function () {
      var result = previousShowPage.apply(this, arguments);
      refresh();
      return result;
    };
  }
  var previousEnterApp = window.enterApp;
  if (typeof previousEnterApp === 'function') {
    window.enterApp = function () {
      var result = previousEnterApp.apply(this, arguments);
      refresh();
      return result;
    };
  }
  new MutationObserver(refresh).observe(app, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);
  window.addEventListener('focus', checkForUpdate);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkForUpdate(); });
  window.setInterval(checkForUpdate, 15 * 60 * 1000);
  replaceBrand();
  updateInstallButton();
  updateConnection();
  refresh();
})();
