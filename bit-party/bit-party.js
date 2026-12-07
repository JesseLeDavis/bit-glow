// Bit Party page: the waitlist form posts to /api/waitlist.php, which saves to the admin panel's Waitlist tab.

(function () {
    const form = document.getElementById('waitlist-form');
    if (!form) return;
    const status = form.querySelector('.form-status');
    const button = form.querySelector('button[type="submit"]');
    const email = form.querySelector('#wl-email');

    function show(kind, text) {
        status.className = 'form-status ' + kind;
        status.textContent = text;
        status.hidden = false;
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!email.value.trim() || !email.checkValidity()) {
            show('error', 'Enter a valid email address, like you@example.com.');
            email.focus();
            return;
        }

        const data = new FormData(form);
        button.disabled = true;
        button.textContent = 'Joining...';
        status.hidden = true;

        try {
            const resp = await fetch('/api/waitlist.php', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: data.get('email'),
                    interest: data.get('interest') || 'either',
                    website: data.get('website') || ''
                })
            });
            const result = await resp.json().catch(() => ({}));
            if (!resp.ok || !result.success) throw new Error(result.error || '');

            show('success', result.already
                ? "You're already on the list. I've updated how you'd like yours."
                : "You're on the list. I'll email you when the first batch is ready.");
            form.reset();
        } catch (err) {
            show('error', err.message || "Your signup didn't go through. Try again in a minute, or email hello@bitglow.tech.");
        } finally {
            button.disabled = false;
            button.textContent = 'Join the waitlist';
        }
    });
})();
