// Spanish for the fan side. Screens are written in English; when Spanish is on, this swaps known interface text
// (text nodes, placeholders, labels, titles) as screens render, so artist names, show titles and posts stay as
// written. Text that doesn't match the list stays in English. Mark anything that must never change with
// data-noi18n or translate="no".
const KEY = 'nd_lang';
export const LANGS = [['en', 'English'], ['es', 'Español']];
export function currentLang() {
  let v = null;
  try { v = localStorage.getItem(KEY); } catch {}
  if (v === 'en' || v === 'es') return v;
  return /^es\b/i.test(navigator.language || '') ? 'es' : 'en';
}
export const locale = () => currentLang() === 'es' ? 'es-US' : undefined;
export function setLang(l) {
  try { localStorage.setItem(KEY, l); } catch {}
  location.reload();
}

// exact matches (after trimming and collapsing spaces)
const ES = {
  // shell: header, tab bar, footer, menu
  'Skip to content': 'Ir al contenido', 'Menu': 'Menú', 'Shows': 'Shows', 'Tonight': 'Esta noche', 'Artists': 'Artistas', 'Studios': 'Estudios',
  'Community': 'Comunidad', 'My stuff': 'Lo mío', 'Sign in': 'Entrar', 'Sign out': 'Salir', 'Ticket': 'Boleto', 'Tickets': 'Boletos',
  'Demo mode: sample data, pretend payments.': 'Modo demo: datos de ejemplo, pagos de mentira.', 'Signed in as': 'Sesión de', 'Switch person': 'Cambiar de persona', 'Reset demo': 'Reiniciar demo',
  'Show tickets': 'Ver boletos', 'By artists, for artists.': 'De artistas, para artistas.', 'By artists, for artists': 'De artistas, para artistas',
  'Visit RMP': 'Visita RMP', 'Contact': 'Contacto', 'About': 'Acerca de', 'Terms': 'Términos', 'Privacy': 'Privacidad', 'Theme': 'Tema', 'Language': 'Idioma',
  'Get the app': 'Instala la app', 'Synthwave': 'Synthwave', 'Dark': 'Oscuro', 'Light': 'Claro', 'Retro': 'Retro', 'Underground': 'Underground',
  'Nightdrive, home': 'Nightdrive, inicio', 'Search': 'Buscar', 'Search (press /)': 'Buscar (presiona /)', 'Main': 'Principal', 'Quick links': 'Accesos rápidos', 'Footer': 'Pie de página',
  'Loading': 'Cargando', 'Loading…': 'Cargando…', 'Tuning in': 'Sintonizando', 'Warming up the amps': 'Calentando los amplis', 'Checking the guest list': 'Revisando la lista', 'Finding the venue': 'Buscando el lugar',
  'Page not found': 'Página no encontrada', 'Go to shows': 'Ver shows', 'Continue': 'Continuar', 'Thanks': 'Gracias', 'Payment complete': 'Pago completo',
  'You’re going. Your tickets are in My stuff.': 'Vas a ir. Tus boletos están en Lo mío.',
  // home and show lists
  'Shows near': 'Shows cerca de', 'Change location': 'Cambiar ubicación', 'City or neighborhood': 'Ciudad o barrio', 'Next RMP show': 'Próximo show de RMP',
  'Get free tickets': 'Boletos gratis', 'What to do tonight': 'Qué hacer esta noche', 'For you': 'Para ti', 'Filter shows': 'Filtrar shows',
  'When': 'Cuándo', 'Where': 'Dónde', 'Distance': 'Distancia', 'Genre': 'Género', 'Any date': 'Cualquier fecha', 'Next 7 days': 'Próximos 7 días', 'This weekend': 'Este fin de semana',
  'Any distance': 'Cualquier distancia', 'All genres': 'Todos los géneros', 'Only who I follow': 'Solo a quienes sigo', 'Free': 'Gratis', 'Sold out': 'Agotado', 'Sold out.': 'Agotado.',
  'Presale now': 'Preventa ahora', 'Spotlight': 'Destacados', 'See recent shows': 'Ver shows recientes', 'Pictures and reviews from shows that just happened.': 'Fotos y reseñas de shows que acaban de pasar.',
  '21 and over. Bring ID.': 'Mayores de 21. Trae identificación.', '18 and over. Bring ID.': 'Mayores de 18. Trae identificación.', 'All ages': 'Todas las edades',
  'Showcases, block parties': 'Showcases, fiestas de barrio',
  // show page
  'Venue page': 'Página del lugar', 'Ages': 'Edades', 'Early bird': 'Preventa temprana', 'each': 'c/u', 'Artists performing': 'Artistas que tocan', 'Host': 'Anfitrión',
  'Getting there': 'Cómo llegar', 'Parking': 'Estacionamiento', 'How to get in': 'Cómo entrar', 'Accessibility': 'Accesibilidad', 'Bags and what to bring': 'Bolsas y qué traer',
  'Presented by': 'Presentado por', 'Sponsors': 'Patrocinadores', 'Plans with friends': 'Planes con amigos', 'Pick a spot to meet and see who’s in. Only the friends you invite see it.': 'Elige dónde verse y mira quién se apunta. Solo lo ven los amigos que invites.',
  'Make a plan': 'Hacer un plan', 'I’m in': 'Me apunto', 'Pass': 'Paso', 'Ride together': 'Vayan juntos', 'Offer a ride or ask for one. Only your friends going will see it.': 'Ofrece un aventón o pide uno. Solo lo ven tus amigos que van.',
  'Offer a ride': 'Ofrecer aventón', 'Need a ride': 'Necesito aventón', 'Hype wall': 'Muro del hype', 'hype wall': 'muro del hype', 'Post to everyone going': 'Publica para todos los que van', 'Post': 'Publicar',
  'Everyone can see the wall. Be nice; the host can delete posts.': 'Todos ven el muro. Sé amable; el anfitrión puede borrar publicaciones.', 'People with tickets can post here.': 'Quienes tienen boleto pueden publicar aquí.',
  'Who else is coming? What do you want to hear?': '¿Quién más viene? ¿Qué quieres escuchar?', 'Reactions': 'Reacciones', 'Fire': 'Fuego', 'Love': 'Amor', 'Hype': 'Hype', 'Funny': 'Risa',
  'Share': 'Compartir', 'Invite friends': 'Invitar amigos', 'Add to calendar': 'Agregar al calendario', 'Following': 'Siguiendo', 'Follow': 'Seguir', '☆ Interested': '☆ Me interesa',
  'Show my tickets': 'Ver mis boletos', 'Show my ticket': 'Ver mi boleto', 'Starts in': 'Empieza en', 'days': 'días', 'hours': 'horas', 'min': 'min', 'sec': 'seg',
  'Tickets on sale in': 'Boletos a la venta en', 'Presale starts in': 'La preventa empieza en', 'Presale now. General sale in': 'Preventa ahora. Venta general en',
  'How many': 'Cuántos', 'Have a promo code?': '¿Tienes un código de promoción?', 'Promo code': 'Código de promoción', 'Apply': 'Aplicar', 'Enter a code.': 'Escribe un código.',
  'This is a gift': 'Es un regalo', 'Buy tickets': 'Comprar boletos', 'Buy as a gift': 'Comprar de regalo', 'Get free tickets as a gift': 'Boletos gratis de regalo', 'Get tickets with credit': 'Pagar con crédito',
  'Use my Nightdrive credit': 'Usar mi crédito de Nightdrive', 'Ticket type': 'Tipo de boleto', 'Password': 'Contraseña', 'From the person who invited you': 'De quien te invitó', 'Presale code': 'Código de preventa',
  'Their email (optional)': 'Su correo (opcional)', 'Note (optional)': 'Nota (opcional)', 'If you add it, only someone signed in with that email can claim it.': 'Si lo agregas, solo quien entre con ese correo puede reclamarlo.',
  'After you pay, you get a link for each ticket to send them. The tickets stay yours until they claim them.': 'Después de pagar, recibes un enlace por boleto para mandárselo. Los boletos siguen siendo tuyos hasta que los reclamen.',
  'Happy birthday. See you up front.': 'Feliz cumpleaños. Nos vemos adelante.', 'Pay what you can': 'Paga lo que puedas',
  'By buying, you agree to the': 'Al comprar, aceptas los', 'By getting tickets, you agree to the': 'Al sacar boletos, aceptas los', 'Terms of Use': 'Términos de uso',
  'Let my friends see I’m going': 'Que mis amigos vean que voy', 'Giveaway': 'Sorteo', 'Giveaways': 'Sorteos', 'Enter': 'Participar', 'Get tickets': 'Comprar boletos',
  'Pictures from this event': 'Fotos de este evento', 'Reviews': 'Reseñas', 'Directions': 'Cómo llegar', 'Show details': 'Detalles del show', 'Also coming up:': 'También viene:',
  'This show already happened.': 'Este show ya pasó.', 'Tickets aren’t available.': 'No hay boletos disponibles.', 'Check back when the countdown ends.': 'Vuelve cuando termine la cuenta regresiva.',
  'See the recap': 'Ver el resumen', 'Add pictures': 'Agregar fotos', 'This is a private show. Enter the password to get tickets.': 'Es un show privado. Escribe la contraseña para sacar boletos.',
  'That password isn’t right.': 'Esa contraseña no es correcta.', 'Private show': 'Show privado',
  // My stuff
  'Passport': 'Pasaporte', 'Updates': 'Novedades', 'Friends': 'Amigos', 'Orders': 'Pedidos', 'Account': 'Cuenta',
  'Get a reminder the day before your show, and hear about set time changes.': 'Recibe un recordatorio el día antes de tu show y entérate de cambios de horario.',
  'Turn on notifications': 'Activar notificaciones', 'Not now': 'Ahora no', 'The shows, the artists, the venues. See it and share it.': 'Los shows, los artistas, los lugares. Míralo y compártelo.',
  'Gift cards': 'Tarjetas de regalo', 'Put my shows on my calendar': 'Poner mis shows en mi calendario', 'Valid': 'Válido', 'Send to a friend': 'Mandar a un amigo', 'Tap a code at the door.': 'Toca un código en la entrada.',
  'Past': 'Pasados', 'Checked in': 'Registrado', 'The recap': 'El resumen', 'Rate this show': 'Califica este show', 'No upcoming tickets.': 'No tienes boletos próximos.',
  'Show passport': 'Pasaporte de shows', 'stamps': 'sellos', 'Regular.': 'Habitual.', 'Three shows in.': 'Ya van tres shows.', 'Insider': 'De casa',
  'At 5 stamps you get into passport presales, early tickets for shows that offer them.': 'Con 5 sellos entras a las preventas del pasaporte: boletos antes, en los shows que las ofrecen.',
  'Milestones': 'Logros', 'First stamp': 'Primer sello', 'Your first night out on Nightdrive.': 'Tu primera noche con Nightdrive.', 'Regular': 'Habitual',
  'Passport presales open up: early tickets for shows that offer them.': 'Se abren las preventas del pasaporte: boletos antes, en los shows que las ofrecen.',
  'Night owl': 'Búho nocturno', 'Ten nights of live music.': 'Diez noches de música en vivo.', 'Legend': 'Leyenda', 'Twenty-five shows. The scene knows you.': 'Veinticinco shows. La escena te conoce.',
  'Most seen': 'Más visto', 'Rooms': 'Lugares', 'From': 'De', 'Add friends': 'Agregar amigos', 'Share your link or QR code. Friends see the shows you mark as going.': 'Comparte tu enlace o código QR. Tus amigos ven los shows a los que vas.',
  'Share my friend link': 'Compartir mi enlace de amigo', 'Invites': 'Invitaciones', 'invited you to': 'te invitó a', 'See the show': 'Ver el show', 'Dismiss': 'Descartar',
  'Friend requests': 'Solicitudes de amistad', 'wants to be friends': 'quiere ser tu amigo', 'Accept': 'Aceptar', 'Decline': 'Rechazar', 'Plans': 'Planes', 'Answer': 'Responder',
  'What your friends are up to': 'Qué andan haciendo tus amigos', 'posted on the': 'publicó en el', 'is going to': 'va a', 'rated': 'calificó', 'added a picture from': 'agregó una foto de',
  'Friends going': 'Amigos que van', 'going to': 'va a', 'Remove': 'Quitar', 'Put their shows on my calendar': 'Poner sus shows en mi calendario', 'Group': 'Grupo',
  'Date': 'Fecha', 'Artist': 'Artista', 'Items': 'Artículos', 'Total': 'Total', 'Status': 'Estado', 'Paid': 'Pagado', 'Shipped': 'Enviado', 'Refunded': 'Reembolsado',
  'How Nightdrive looks on this device. You can also change it at the bottom of any page.': 'Cómo se ve Nightdrive en este dispositivo. También lo puedes cambiar al final de cualquier página.',
  'Neon sunset over a starfield': 'Atardecer neón sobre un cielo de estrellas', 'Quiet and plain, easy on the eyes': 'Tranquilo y sencillo, suave a la vista', 'Bright, for daytime': 'Claro, para el día',
  'Seventies poster: cream, orange and brown': 'Póster setentero: crema, naranja y café', 'Hand drawn and grimy, red on black': 'A mano y sucio, rojo sobre negro',
  'Booking requests': 'Solicitudes de contratación', 'Notifications': 'Notificaciones', 'Notifications on this device': 'Notificaciones en este dispositivo',
  'Show reminders the day before, messages from artists you follow, waitlist spots and giveaway wins, on this device.': 'Recordatorios el día antes, mensajes de artistas que sigues, lugares de la lista de espera y sorteos ganados, en este dispositivo.',
  'Registered as': 'Registrado como', 'Fan': 'Fan', 'Discover local and independent artists, find shows near you, buy tickets and merch.': 'Descubre artistas locales e independientes, encuentra shows cerca y compra boletos y merch.',
  'Save': 'Guardar', 'Ad measurement': 'Medición de anuncios', 'Let Nightdrive share my activity with Meta to measure ads': 'Dejar que Nightdrive comparta mi actividad con Meta para medir anuncios',
  'When this is off, no Meta pixel loads and our server sends Meta nothing about your purchases.': 'Si está apagado, no se carga el píxel de Meta y nuestro servidor no le manda nada a Meta sobre tus compras.',
  'Learn more': 'Más información', 'Delete account': 'Borrar cuenta', 'Delete my account': 'Borrar mi cuenta', ', about': ', sobre',
  'Removes your sign-in, your profiles, shows nobody bought tickets to, merch, rooms and who you follow. Past ticket, order and booking records stay, without your name, for taxes and refunds. This can’t be undone.': 'Borra tu acceso, tus perfiles, los shows sin boletos vendidos, merch, salas y a quién sigues. Los registros de boletos, pedidos y reservas se quedan, sin tu nombre, por impuestos y reembolsos. No se puede deshacer.',
  // tonight / ticket
  'Have your photo ID ready.': 'Ten lista tu identificación con foto.', 'Previous': 'Anterior', 'Next': 'Siguiente', 'Previous ticket': 'Boleto anterior', 'Next ticket': 'Boleto siguiente',
  'Turn your brightness up and show this at the door.': 'Sube el brillo y enséñalo en la entrada.', 'Ticket QR code': 'Código QR del boleto', 'Sections': 'Secciones',
  // search
  'Search Nightdrive': 'Buscar en Nightdrive', 'Artists and DJs': 'Artistas y DJs', 'Shows, artists, venues, genres': 'Shows, artistas, lugares, géneros', 'Clear': 'Borrar', 'Venues': 'Lugares', 'Genres': 'Géneros',
  'No results.': 'Sin resultados.',
  // gift cards
  'Nightdrive credit for tickets to any show, from any artist or venue on Nightdrive. It doesn’t expire.': 'Crédito de Nightdrive para boletos de cualquier show, de cualquier artista o lugar en Nightdrive. No vence.',
  'Your credit': 'Tu crédito', 'Add a gift card code to get credit.': 'Agrega un código de tarjeta de regalo para tener crédito.', 'Add a gift card': 'Agregar una tarjeta de regalo', 'Code': 'Código',
  'Add to my credit': 'Agregar a mi crédito', 'Buy a gift card': 'Comprar una tarjeta de regalo', 'Amount': 'Monto', 'Other': 'Otro', 'Who’s it for? (optional)': '¿Para quién es? (opcional)',
  'Good for any show': 'Válida para cualquier show', 'Buy gift card': 'Comprar tarjeta de regalo', 'History': 'Historial', 'Gift card': 'Tarjeta de regalo', 'Tickets with credit': 'Boletos con crédito',
  'After you pay, you get a code and a link to send. You can also keep it and add it to your own credit.': 'Después de pagar, recibes un código y un enlace para mandar. También puedes quedártela y agregarla a tu crédito.',
  'Gift cards are bought from Nightdrive and can be used for tickets to any show sold on Nightdrive. They can’t be exchanged for cash unless the law requires it. If a show is cancelled or you’re refunded, the part paid with credit comes back as credit. See the': 'Las tarjetas de regalo se compran a Nightdrive y sirven para boletos de cualquier show que se venda en Nightdrive. No se cambian por efectivo salvo que la ley lo exija. Si se cancela un show o te reembolsan, la parte pagada con crédito regresa como crédito. Lee los',
  'Their name, shown on the card': 'Su nombre, aparece en la tarjeta', 'Happy birthday. Pick a good one.': 'Feliz cumpleaños. Escoge uno bueno.', 'Your gift card is ready': 'Tu tarjeta de regalo está lista',
  'Gift cards you bought': 'Tarjetas de regalo que compraste', 'Not used yet.': 'Sin usar.', 'Added to your credit.': 'Agregada a tu crédito.', 'Used. Someone added it to their credit.': 'Usada. Alguien la agregó a su crédito.',
  'Send it': 'Mandarla', 'Send': 'Mandar', 'Copy link': 'Copiar enlace', 'Copy code': 'Copiar código', 'Add to my account': 'Agregar a mi cuenta', 'Link copied.': 'Enlace copiado.', 'Code copied.': 'Código copiado.',
  'Gift cards aren’t on sale yet. If you have a code, you can still add it above.': 'Las tarjetas de regalo aún no están a la venta. Si tienes un código, igual lo puedes agregar arriba.',
  'Gift card codes look like ND-ABCD-EFGH-JKLM.': 'Los códigos se ven así: ND-ABCD-EFGH-JKLM.', 'That code doesn’t match a gift card.': 'Ese código no es de ninguna tarjeta de regalo.',
  'You already added this gift card.': 'Ya agregaste esta tarjeta de regalo.', 'This gift card was already used.': 'Esta tarjeta de regalo ya se usó.', 'Amount in dollars': 'Monto en dólares',
  // artist page
  'followers': 'seguidores', 'upcoming show': 'show próximo', 'upcoming shows': 'shows próximos', 'show played': 'show tocado', 'shows played': 'shows tocados', 'Press kit': 'Kit de prensa',
  'Answer friend request': 'Responder solicitud de amistad', 'Add their shows to my calendar': 'Poner sus shows en mi calendario', 'Merch': 'Merch', 'Size': 'Talla', 'Add to cart': 'Agregar al carrito',
  'Reply from the host': 'Respuesta del anfitrión', 'Verified': 'Verificado', 'Verified by Nightdrive': 'Verificado por Nightdrive', 'Cart': 'Carrito', 'Checkout': 'Pagar',
  // year in review
  'Home base': 'Tu lugar', 'Busiest month': 'Mes más movido', 'Your sound': 'Tu sonido', 'Share my 2026': 'Compartir mi 2026', 'Save the picture': 'Guardar la imagen', 'shows': 'shows', 'show': 'show',
  // community
  'The people and places around the shows.': 'La gente y los lugares alrededor de los shows.', 'Groups': 'Grupos', 'Crews, collectives and labels putting on shows together.': 'Crews, colectivos y sellos que hacen shows juntos.',
  'Photographers and videographers': 'Fotógrafos y videógrafos', 'Book someone to shoot your show or make your video.': 'Contrata a alguien para fotografiar tu show o hacer tu video.',
  'Forum': 'Foro', 'Ask questions, find people to work with, talk shop.': 'Haz preguntas, encuentra con quién trabajar, habla del oficio.', 'Cities and venues': 'Ciudades y lugares', 'Shows, venues and local scenes by city.': 'Shows, lugares y escenas locales por ciudad.',
  // sign in
  'One account for finding shows, promoting your music or running a studio.': 'Una cuenta para encontrar shows, promover tu música o llevar un estudio.', 'About Nightdrive': 'Acerca de Nightdrive',
  'Pick someone to try it as. Payments are pretend.': 'Elige a alguien para probar. Los pagos son de mentira.', 'Or start fresh': 'O empieza de cero', 'Your name': 'Tu nombre', 'Email': 'Correo',
  'Create demo account': 'Crear cuenta demo', 'Create account': 'Crear cuenta', 'By continuing, you agree to the': 'Al continuar, aceptas los', '. See how we handle your information in our': '. Mira cómo manejamos tu información en nuestra',
  'Privacy Policy': 'Política de privacidad', 'Continue with Google': 'Continuar con Google', 'I have an account': 'Ya tengo cuenta', 'I’m new': 'Soy nuevo', 'or use email': 'o usa tu correo', 'Welcome': 'Bienvenido', 'Your roles': 'Tus roles',
  // demo checkout
  'Demo stand-in for Stripe Checkout. No card is charged.': 'Demo en lugar de Stripe Checkout. No se cobra ninguna tarjeta.', 'Pay with test card': 'Pagar con tarjeta de prueba', 'Cancel': 'Cancelar', 'Checkout expired': 'El pago expiró',
  // common messages
  'Shows, tickets and your stuff in English or Spanish. Artists’ own words stay as they wrote them.': 'Shows, boletos y lo tuyo en inglés o español. Lo que escriben los artistas se queda como lo escribieron.',
  'DJ': 'DJ', 'as': 'como', 'Scan tickets': 'Escanear boletos', ': artists you’ve asked to book, and their answers.': ': artistas que pediste contratar y sus respuestas.',
  'Pick any. Turning one off takes that profile off the site; it’s kept, so turning it back on brings it back.': 'Elige los que quieras. Si apagas uno, ese perfil sale del sitio; se guarda, así que al volver a prenderlo regresa.',
  'Build your profile, promote your music, sell tickets and merch, and book studio time.': 'Arma tu perfil, promueve tu música, vende boletos y merch y reserva tiempo de estudio.',
  'Show off your sound and your mixes, get booked on lineups, sell tickets to your nights, and book studio time.': 'Muestra tu sonido y tus mezclas, entra a carteles, vende boletos para tus noches y reserva estudio.',
  'Event coordinator': 'Coordinador de eventos', 'Promote and run events: post shows, sell tickets, build lineups and run the door.': 'Promueve y organiza eventos: publica shows, vende boletos, arma carteles y lleva la entrada.',
  'Media creator': 'Creador de contenido', 'Photographers, videographers and content creators: show your portfolio and get hired to cover shows.': 'Fotógrafos, videógrafos y creadores: muestra tu portafolio y que te contraten para cubrir shows.',
  'Studio': 'Estudio', 'Show off your rooms and gear, and take paid bookings from artists.': 'Muestra tus salas y equipo, y recibe reservas pagadas de artistas.',
  'Venue': 'Lugar', 'List your room, post gigs that artists and DJs apply for, and take date requests.': 'Publica tu lugar y fechas a las que se postulan artistas y DJs, y recibe solicitudes de fecha.',
  'Fan: follows a few artists, has tickets': 'Fan: sigue a algunos artistas, tiene boletos', 'Artist: hosts shows, sells merch, books studios': 'Artista: organiza shows, vende merch, reserva estudios',
  'Studio owner: rooms and bookings': 'Dueño de estudio: salas y reservas', 'Event coordinator: puts on shows with other artists': 'Coordinador de eventos: hace shows con otros artistas',
  'Media creator: shoots shows, gets coverage requests': 'Creador de contenido: fotografía shows, recibe solicitudes', 'Venue: posts gigs, answers date requests': 'Lugar: publica fechas, responde solicitudes',
  'Print a gift card': 'Imprimir una tarjeta de regalo', 'Print': 'Imprimir', 'Back to gift cards': 'Volver a tarjetas de regalo', 'Save ink: white background, colored lines': 'Ahorrar tinta: fondo blanco, líneas de color',
  'Prints on one letter-size page. Hand over the top, and cut out the small card for a wallet.': 'Se imprime en una hoja tamaño carta. Entrega la parte de arriba y recorta la tarjeta pequeña para la cartera.',
  'In the print window, turn on “Background graphics” to get the colors.': 'En la ventana de impresión, activa “Gráficos de fondo” para que salgan los colores.',
  'This gift card was already used, so the code won’t work again.': 'Esta tarjeta de regalo ya se usó, así que el código no volverá a funcionar.',
  'Gift card for live shows': 'Tarjeta de regalo para shows en vivo', 'How to use it': 'Cómo usarla', 'Scan the code, or go to': 'Escanea el código, o entra a', 'and open Gift cards.': 'y abre Tarjetas de regalo.',
  'Sign in and add this code:': 'Entra a tu cuenta y agrega este código:', 'Pick any show. At checkout, use your Nightdrive credit.': 'Elige cualquier show. Al pagar, usa tu crédito de Nightdrive.',
  'Good for tickets to any show on Nightdrive. It doesn’t expire. Can’t be exchanged for cash unless the law requires it. Keep the code private: anyone who has it can add it.': 'Sirve para boletos de cualquier show en Nightdrive. No vence. No se cambia por efectivo salvo que la ley lo exija. Guarda el código en privado: cualquiera que lo tenga puede agregarlo.',
  'Cut along the dashed line for a card that fits a wallet.': 'Recorta por la línea punteada para una tarjeta que cabe en la cartera.', 'nightdrive.life · Gift cards': 'nightdrive.life · Tarjetas de regalo',
  'That isn’t one of the gift cards you bought.': 'Esa no es una de las tarjetas de regalo que compraste.', 'Your gift cards': 'Tus tarjetas de regalo', 'Scan to add this gift card': 'Escanea para agregar esta tarjeta de regalo',
  'Scan, or add it at nightdrive.life · Gift cards': 'Escanea, o agrégala en nightdrive.life · Tarjetas de regalo', 'Layout': 'Diseño', 'Wallet cards, 8 a page': 'Tarjetas de cartera, 8 por hoja', 'A full page each': 'Una hoja por tarjeta',
  'One letter-size page. Hand over the top, and cut out the small card for a wallet.': 'Una hoja tamaño carta. Entrega la parte de arriba y recorta la tarjeta pequeña para la cartera.', 'This gift card was cancelled.': 'Esta tarjeta de regalo fue cancelada.',
  'Sign in first.': 'Primero entra a tu cuenta.', 'Something went wrong.': 'Algo salió mal.', 'Try again': 'Intentar de nuevo', 'Close': 'Cerrar', 'Back': 'Atrás', 'Done': 'Listo', 'Yes': 'Sí', 'No': 'No', 'Edit': 'Editar', 'Delete': 'Borrar',
  'Copied.': 'Copiado.', 'Saved.': 'Guardado.', 'That show doesn’t exist.': 'Ese show no existe.', 'Enter a promo code.': 'Escribe un código de promoción.',
  'under a mile': 'a menos de una milla', 'Months': 'Meses', 'Today': 'Hoy', 'Tomorrow': 'Mañana', 'Tonight, ': 'Esta noche, ',
};

const n = s => Number(s);
const pl = (k, one, many) => n(k) === 1 ? one : many;
const CHUNKS = { Mon: 'lun', Tue: 'mar', Wed: 'mié', Thu: 'jue', Fri: 'vie', Sat: 'sáb', Sun: 'dom', Jan: 'ene', Feb: 'feb', Mar: 'mar', Apr: 'abr', May: 'may', Jun: 'jun', Jul: 'jul', Aug: 'ago', Sep: 'sep', Oct: 'oct', Nov: 'nov', Dec: 'dic' };
const MONTHS = { January: 'enero', February: 'febrero', March: 'marzo', April: 'abril', May: 'mayo', June: 'junio', July: 'julio', August: 'agosto', September: 'septiembre', October: 'octubre', November: 'noviembre', December: 'diciembre' };
// English dates written by views with a fixed locale: "Thu, Dec 17", "December 2026", "2 PM"
const dateEs = s => s.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/g, m => MONTHS[m])
  .replace(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) (\d{1,2})\b/g, (_, m, day) => `${day} de ${m}`)
  .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/g, (_, d, m, day) => `${CHUNKS[d]}, ${day} de ${CHUNKS[m]}`)
  .replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b/g, (_, m, day) => `${day} de ${CHUNKS[m]}`)
  .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, d => CHUNKS[d])
  .replace(/(\d{1,2}(?::\d{2})?) ?AM\b/g, '$1 a.m.').replace(/(\d{1,2}(?::\d{2})?) ?PM\b/g, '$1 p.m.');
const looksDate = s => s.length <= 40 && /\d|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Tonight|Today|Tomorrow)\b|\b(?:lun|mar|mié|jue|vie|sáb|dom)\b/.test(s);
const looksTime = s => /^\d{1,2}(?::\d{2})?\s?(?:[AP]M|[ap]\.\s?m\.)$/i.test(s.trim());
const dayWords = s => s.replace(/\bTonight\b/, 'Esta noche').replace(/\bToday\b/, 'Hoy').replace(/\bTomorrow\b/, 'Mañana');

// templates with numbers, dates or names in them
const PATTERNS = [
  [/^(\d+) upcoming shows? within (\d+) miles\.$/, (_, a, b) => `${a} ${pl(a, 'show próximo', 'shows próximos')} a menos de ${b} millas.`],
  [/^Within (\d+) mi$/, (_, a) => `A menos de ${a} mi`],
  [/^([\d.]+) mi away$/, (_, a) => `a ${a} mi`],
  [/^More in (.+)$/, (_, a) => `Más en ${a}`],
  [/^(\d+) left$/, (_, a) => `${pl(a, 'Queda', 'Quedan')} ${a}`],
  [/^(\d+) of (\d+) left$/, (_, a, b) => `${pl(a, 'Queda', 'Quedan')} ${a} de ${b}`],
  [/^From (\$[\d,.]+)$/, (_, a) => `Desde ${a}`],
  [/^On sale (.+)$/, (_, a) => `A la venta ${dateEs(a)}`],
  [/^(\d+) pictures?$/, (_, a) => `${a} ${pl(a, 'foto', 'fotos')}`],
  [/^from (\d+) reviews?$/, (_, a) => `de ${a} ${pl(a, 'reseña', 'reseñas')}`],
  [/^\((\d+) reviews?\)$/, (_, a) => `(${a} ${pl(a, 'reseña', 'reseñas')})`],
  [/^(\d+) posts?$/, (_, a) => `${a} ${pl(a, 'publicación', 'publicaciones')}`],
  [/^(\d+) (min|hr) ago$/, (_, a, u) => `hace ${a} ${u === 'hr' ? 'h' : 'min'}`],
  [/^(\d+) days? ago$/, (_, a) => `hace ${a} ${pl(a, 'día', 'días')}`],
  [/^just now$/i, () => 'ahora'],
  [/^(\d+) out of 5 stars$/, (_, a) => `${a} de 5 estrellas`],
  [/^(Fire|Love|Hype|Funny), (\d+)$/, (_, r, a) => `${ES[r]}, ${a}`],
  [/^(\d+) open giveaways?$/, (_, a) => `${a} ${pl(a, 'sorteo abierto', 'sorteos abiertos')}`],
  [/^(\d+) winners?\. Closes (.+)\.$/, (_, a, d) => `${a} ${pl(a, 'ganador', 'ganadores')}. Cierra ${dateEs(d)}.`],
  [/^(\d+) open now\. Free to enter\.$/, (_, a) => `${a} ${pl(a, 'abierto', 'abiertos')} ahora. Participar es gratis.`],
  [/^You have (\d+) tickets?\.$/, (_, a) => `Tienes ${a} ${pl(a, 'boleto', 'boletos')}.`],
  [/^Ticket (\d+) of (\d+)$/, (_, a, b) => `Boleto ${a} de ${b}`],
  [/^Tickets \((\d+)\)$/, (_, a) => `Boletos (${a})`], [/^Passport \((\d+)\)$/, (_, a) => `Pasaporte (${a})`], [/^Following \((\d+)\)$/, (_, a) => `Siguiendo (${a})`],
  [/^Orders \((\d+)\)$/, (_, a) => `Pedidos (${a})`], [/^Friends \((\d+)\)$/, (_, a) => `Amigos (${a})`],
  [/^Updates \((\d+) new\)$/, (_, a) => `Novedades (${a} ${pl(a, 'nueva', 'nuevas')})`], [/^Friends \((\d+) new\)$/, (_, a) => `Amigos (${a} ${pl(a, 'nuevo', 'nuevos')})`],
  [/^(\d+) new updates? in Updates\.$/, (_, a) => `${a} ${pl(a, 'novedad nueva', 'novedades nuevas')} en Novedades.`],
  [/^(\d+) upcoming$/, (_, a) => `${a} ${pl(a, 'próximo', 'próximos')}`],
  [/^(\d+) results?$/, (_, a) => `${a} ${pl(a, 'resultado', 'resultados')}`],
  [/^(\d+) more to$/, (_, a) => `${a} más para`],
  [/^Show QR code for ticket (.+)$/, (_, a) => `Ver código QR del boleto ${a}`],
  [/^You follow (.+)$/, (_, a) => `Sigues a ${a}`],
  [/^You’ve seen (.+) before$/, (_, a) => `Ya viste a ${a}`],
  [/^Your friends? (?:is|are) going$/, () => 'Tus amigos van'],
  [/^(.+) is going$/, (_, a) => `${a} va`], [/^is going\.$/, () => 'va.'],
  [/^(.+) invited you$/, (_, a) => `${a} te invitó`],
  [/^More from (.+)$/, (_, a) => `Más de ${a}`], [/^Book (.+)$/, (_, a) => `Contratar a ${a}`], [/^Directions to (.+)$/, (_, a) => `Cómo llegar a ${a}`], [/^About (.+)$/, (_, a) => `Acerca de ${a}`],
  [/^Next: (.+)$/, (_, a) => `Próximo: ${dateEs(a)}`],
  [/^Tonight, (.+)$/, (_, a) => `Esta noche, ${dateEs(a)}`],
  [/^Early-bird price now, (\d+) left, until (.+)\.$/, (_, a, d) => `Precio de preventa temprana: ${pl(a, 'queda', 'quedan')} ${a}, hasta ${dateEs(d)}.`],
  [/^Early-bird prices? now(.*)\.$/, (_, r) => `Precio de preventa temprana${dateEs(r.replace(/, (\d+) left/, (m, a) => `, ${pl(a, 'queda', 'quedan')} ${a}`).replace(/, until /, ', hasta '))}.`],
  [/^Buy (\$[\d,]+) gift card$/, (_, a) => `Comprar tarjeta de ${a}`],
  [/^For ([^.]{1,40})$/, (_, a) => `Para ${a}`],
  [/^You have (\$[\d,.]+)\. It pays for all of this order\.$/, (_, a) => `Tienes ${a}. Cubre toda la compra.`],
  [/^You have (\$[\d,.]+)\. It pays (\$[\d,.]+); (\$[\d,.]+) goes on your card\.$/, (_, a, b, c) => `Tienes ${a}. Cubre ${b}; ${c} van a tu tarjeta.`],
  [/^(\$[\d,.]+) added\. Your credit is (\$[\d,.]+)\.$/, (_, a, b) => `Se agregaron ${a}. Tu crédito es de ${b}.`],
  [/^Paid with credit\. (\d+) tickets? saved to My stuff\.$/, (_, a) => `Pagado con crédito. ${a} ${pl(a, 'boleto guardado', 'boletos guardados')} en Lo mío.`],
  [/^You’re on the list\. (\d+) tickets? saved to My stuff\.$/, (_, a) => `Estás en la lista. ${a} ${pl(a, 'boleto guardado', 'boletos guardados')} en Lo mío.`],
  [/^Send the code to (.+)\. They add it on this page, or open the link\.$/, (_, a) => `Mándale el código a ${a}. Lo agrega en esta página, o abre el enlace.`],
  [/^Send the code\. They add it on this page, or open the link\.$/, () => 'Manda el código. Lo agregan en esta página, o abren el enlace.'],
  [/^Use it when you buy tickets: tick “Use my Nightdrive credit” on the show page\.$/, () => 'Úsalo al comprar boletos: marca “Usar mi crédito de Nightdrive” en la página del show.'],
  [/^Your (\d{4}) on Nightdrive$/, (_, a) => `Tu ${a} en Nightdrive`],
  [/^(.+)’s (\d{4})$/, (_, a, y) => `El ${y} de ${a}`],
  [/^First show of (\d{4})$/, (_, a) => `Primer show de ${a}`], [/^See (\d{4})$/, (_, a) => `Ver ${a}`], [/^Share my (\d{4})$/, (_, a) => `Compartir mi ${a}`],
  [/^(\d+) artists? · (\d+) venues?$/, (_, a, b) => `${a} ${pl(a, 'artista', 'artistas')} · ${b} ${pl(b, 'lugar', 'lugares')}`],
  [/^(\d+) times?\. They should know your face by now\.$/, (_, a) => `${a} ${pl(a, 'vez', 'veces')}. Ya deberían conocerte.`],
  [/^(\d+) nights? there\.$/, (_, a) => `${a} ${pl(a, 'noche', 'noches')} ahí.`],
  [/^(\d+) shows? in one month\.$/, (_, a) => `${a} ${pl(a, 'show', 'shows')} en un mes.`],
  [/^(\d+) (days?), (\d+) (hours?), (\d+) min, (\d+) sec$/, (_, d, _d, h, _h, m, s) => `${d} ${pl(d, 'día', 'días')}, ${h} ${pl(h, 'hora', 'horas')}, ${m} min, ${s} seg`],
  [/^Reserve 1, pay (\$[\d,.]+) at the door( with tax)?$/, (_, a, t) => `Reserva 1, paga ${a} en la entrada${t ? ' con impuestos' : ''}`],
  [/^\+ (\$[\d,.]+) tax$/, (_, a) => `+ ${a} de impuestos`],
  [/^(.+) invited you\. (.+), (\d+) in$/, (_, a, b, c) => `${a} te invitó. ${dateEs(b)}, ${c} ${pl(c, 'va', 'van')}`],
  [/^(.+), (\d+) in$/, (_, a, c) => `${dateEs(a)}, ${c} ${pl(c, 'va', 'van')}`],
  [/^(.+)\. (\d+) (min|hr) ago$/, (_, a, b, u) => `${dateEs(a)}. Hace ${b} ${u === 'hr' ? 'h' : 'min'}`],
  [/^(.+)\. (\d+) days? ago$/, (_, a, b) => `${dateEs(a)}. Hace ${b} ${pl(b, 'día', 'días')}`],
  [/^(Artist|DJ|Venue|Studio|Group|Event coordinator|Media creator), (.+)$/, (_, a, b) => `${ES[a]}, ${b}`],
  // "9:00 PM at Empty Bottle", "Thu, Dec 17 at The Hideaway": a date or time, then a place
  [/^(.{1,40}?) at (.+)$/, (_, a, b) => looksTime(b) ? `${dayWords(dateEs(a))} a las ${dateEs(b)}` : looksDate(a) ? `${dayWords(dateEs(a))} en ${b}` : null],
  [/^at (.+)$/, (_, a) => looksTime(a) ? `a las ${dateEs(a)}` : `en ${a}`],
];

function tr(s) {
  const k = s.replace(/\s+/g, ' ').trim();
  if (!k || !/[A-Za-z]/.test(k)) return null;
  if (Object.hasOwn(ES, k)) return ES[k];
  for (const [re, fn] of PATTERNS) { const m = k.match(re); if (m) { const out = fn(...m); if (out != null) return out.replace(/\.\.$/, '.'); } }
  // a bare English date or time ("Thu, Dec 17", "8:00 PM", "December 2026")
  if (/^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:, |$)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d|(?:January|February|March|April|May|June|July|August|September|October|November|December)\b|\d{1,2}(?::\d{2})? ?[AP]M)/.test(k) && k.length <= 40) { const d = dateEs(k); if (d !== k) return d; }
  if (/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/.test(k)) return CHUNKS[k];
  return null;
}
const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
const skip = el => !!el?.closest?.('[data-noi18n],[translate=no],script,style,textarea,code,pre,[contenteditable=""],[contenteditable=true]');
function textNode(t) {
  if (skip(t.parentElement)) return;
  const v = t.nodeValue, out = tr(v);
  if (out == null || out === v.trim()) return;
  const lead = v.match(/^\s*/)[0], trail = v.match(/\s*$/)[0];
  t.nodeValue = lead + out + trail;
}
function element(el) {
  if (skip(el)) return;
  for (const a of ATTRS) { const v = el.getAttribute?.(a); if (v) { const out = tr(v); if (out != null && out !== v) el.setAttribute(a, out); } }
}
export function translateTree(root) {
  if (!root) return;
  if (root.nodeType === 3) return textNode(root);
  if (root.nodeType !== 1) return;
  element(root);
  root.querySelectorAll?.('[placeholder],[aria-label],[title],[alt]').forEach(element);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) textNode(w.currentNode);
}
// translate a string in code (toasts made before they reach the page, document.title)
export const t = s => currentLang() === 'es' ? (tr(s) ?? s) : s;

export function startI18n() {
  const l = currentLang();
  document.documentElement.lang = l;
  if (l !== 'es') return;
  translateTree(document.body);
  const mo = new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'characterData') textNode(m.target);
      else if (m.type === 'attributes') element(m.target);
      else m.addedNodes.forEach(translateTree);
    }
  });
  mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  const ttl = () => { const v = t(document.title); if (v !== document.title) document.title = v; };
  new MutationObserver(ttl).observe(document.querySelector('title') || document.head, { childList: true, subtree: true, characterData: true });
}
