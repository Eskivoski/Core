"use strict";

// The session shell owns access, invitation, control and lease messages.
// Board and report translations live with their renderers.
const MidwayText = (() => {
  const catalog = {
    "onlineRivalOffline": ["Conexión del rival interrumpida. La partida está en pausa.", "Opponent disconnected. The game is paused.", "Verbindung zum Gegner unterbrochen. Die Partie ist pausiert.", "对手已断开连接，对局已暂停。", "O adversário perdeu a conexão. A partida está pausada."],
    "onlineRestored": ["Partida en pausa. Ambos jugadores pueden acordar la reanudación.", "Game paused. Both players can agree to resume.", "Partie pausiert. Beide Spieler können der Fortsetzung zustimmen.", "对局已暂停，双方同意后可继续。", "Partida pausada. Os dois jogadores podem concordar em retomar."],
    "onlinePaused": ["Partida en pausa.", "Game paused.", "Partie pausiert.", "对局已暂停。", "Partida pausada."],
    "onlineCreate": ["Crear partida", "Create game", "Partie erstellen", "创建对局", "Criar partida"],
    "signInToPlay": ["Inicia sesión para jugar a Midway.", "Sign in to play Midway.", "Melde dich an, um Midway zu spielen.", "请登录后游玩中途岛。", "Entre na sua conta para jogar Midway."],
    "invitationSignIn": ["Para aceptar la invitación, introduce tu correo y pulsa «Enviar código». Vuelve a esta página e introduce el código para unirte a la partida.", "To accept the invitation, enter your email and select Send code. Return to this page and enter the code to join the game.", "Gib deine E-Mail-Adresse ein und wähle „Code senden“, um die Einladung anzunehmen. Kehre auf diese Seite zurück und gib den Code ein, um der Partie beizutreten.", "要接受邀请，请输入邮箱地址并选择“发送验证码”。返回此页面并输入验证码即可加入对局。", "Para aceitar o convite, digite seu e-mail e selecione Enviar código. Volte a esta página e digite o código para entrar na partida."],
    "accountRoomDenied": ["Tu cuenta no tiene acceso a esta partida.", "Your account cannot access this game.", "Dein Konto hat keinen Zugriff auf diese Partie.", "你的账户无法访问这场对局。", "Sua conta não tem acesso a esta partida."],
    "pilotReference": ["Referencia de acceso de prueba", "Test access reference", "Testzugangscode", "测试访问码", "Código de acesso de teste"],
    "pilotReferenceFailed": ["La referencia de acceso de prueba no es válida o ha caducado.", "The test access reference is invalid or expired.", "Der Testzugangscode ist ungültig oder abgelaufen.", "测试访问码无效或已过期。", "O código de acesso de teste é inválido ou expirou."],
    "accountEmail": ["Correo electrónico", "Email", "E-Mail", "邮箱", "E-mail"],
    "accountCode": ["Código de acceso", "Access code", "Anmeldecode", "登录验证码", "Código de acesso"],
    "accountSend": ["Enviar código", "Send code", "Code senden", "发送验证码", "Enviar código"],
    "accountSignIn": ["Iniciar sesión", "Sign in", "Anmelden", "登录", "Entrar"],
    "accountChangeEmail": ["Cambiar correo", "Change email", "E-Mail ändern", "更改邮箱", "Alterar e-mail"],
    "accountSent": ["Consulta tu correo e introduce el código.", "Check your email and enter the code.", "Prüfe deine E-Mails und gib den Code ein.", "请查收邮件并输入验证码。", "Consulte o e-mail e insira o código."],
    "accountSendFailed": ["No se pudo enviar el código. Inténtalo más tarde.", "The code could not be sent. Try again later.", "Der Code konnte nicht gesendet werden. Versuche es später erneut.", "无法发送验证码，请稍后重试。", "Não foi possível enviar o código. Tente mais tarde."],
    "accountCodeFailed": ["No se pudo validar el código. Revísalo o solicita otro.", "The code could not be verified. Check it or request a new one.", "Der Code konnte nicht bestätigt werden. Prüfe ihn oder fordere einen neuen an.", "验证码无法验证。请检查或申请新验证码。", "Não foi possível validar o código. Verifique-o ou peça um novo."],
    "switchConfirm": ["Guardar y cambiar","Save and switch","Speichern und wechseln","保存并切换","Salvar e mudar"],
    "switchCancel": ["Cancelar","Cancel","Abbrechen","取消","Cancelar"],
    "switchReview": ["Guardar y pausar {0}. Abrir {1}.","Save and pause {0}. Open {1}.","{0} speichern und pausieren. {1} öffnen.","保存并暂停 {0}。打开 {1}。","Salvar e pausar {0}. Abrir {1}."],
    "switchEmpty": ["No hay otras partidas disponibles.","No other games are available.","Keine weiteren Partien verfügbar.","没有其他可用对局。","Não há outras partidas disponíveis."],
    "switchUnavailable": ["No se pudo cambiar de partida. Comprueba el acceso y vuelve a Mis partidas.","Could not switch games. Check your access and return to My Games.","Wechsel fehlgeschlagen. Prüfe deinen Zugriff und kehre zu Meine Partien zurück.","无法切换对局。请检查访问权限并返回我的对局。","Não foi possível mudar de partida. Verifique o acesso e volte a Minhas partidas."],
    "switchSaveFailed": ["No se pudo guardar la partida actual. Puedes reintentarlo.","Could not save your current game. You can try again.","Die aktuelle Partie konnte nicht gespeichert werden. Versuche es erneut.","无法保存当前对局。请重试。","Não foi possível salvar a partida atual. Tente novamente."],
    "switchRetry": ["No se pudo confirmar el cambio. Reintenta o vuelve a Mis partidas.","Could not confirm the switch. Try again or return to My Games.","Der Wechsel konnte nicht bestätigt werden. Versuche es erneut oder kehre zu Meine Partien zurück.","无法确认切换。请重试或返回我的对局。","Não foi possível confirmar a mudança. Tente novamente ou volte a Minhas partidas."],
    "switchRivalLeft": ["Tu rival ha salido.","Your opponent has left.","Dein Gegner hat die Partie verlassen.","对手已离开。","Seu oponente saiu."],
    "accountGames": ["Mis partidas", "My games", "Meine Partien", "我的对局", "Minhas partidas"],
    "shareGames": ["Invitar desde Mis partidas", "Invite from My Games", "Über „Meine Partien“ einladen", "从“我的对局”邀请玩家", "Convidar em Minhas partidas"],
    "returnSignIn": ["Inicia sesión con la cuenta que usaste en esta partida.", "Sign in with the account you used for this game.", "Melde dich mit dem Konto an, das du für diese Partie verwendet hast.", "请使用参加此对局的账号登录。", "Entre com a conta que usou nesta partida."],
    "playSessionTitle": ["Tu sesión de juego ha vencido", "Your game session expired", "Deine Spielsitzung ist abgelaufen", "你的游戏会话已到期", "A sua sessão de jogo expirou"],
    "playSessionDescription": ["Renueva la sesión para volver a dar órdenes.", "Renew your session to give orders again.", "Verlängere deine Sitzung, um wieder Befehle zu erteilen.", "续期后才能再次下达命令。", "Renove a sessão para voltar a dar ordens."],
    "playSessionRemaining": ["La sesión se cerrará en", "Your session closes in", "Deine Sitzung endet in", "会话将在以下时间后关闭", "A sua sessão termina em"],
    "playSessionSeat": ["La partida y tu plaza se conservan según las reglas del modo.", "Your game and seat are kept according to the rules for this mode.", "Partie und Platz bleiben nach den Regeln des Spielmodus erhalten.", "对局和座位按当前模式的规则保留。", "A partida e a sua vaga são mantidas segundo as regras do modo."],
    "controlOtherRoom": ["Tienes otra partida activa. Usa Mis partidas desde ese tablero para cambiar.", "You have another active game. Use My Games in that board to switch.", "Du hast eine andere aktive Partie. Wechsle dort über Meine Partien.", "你有另一场进行中的对局。请在该对局中使用我的对局进行切换。", "Você tem outra partida ativa. Use Minhas partidas nesse tabuleiro para mudar."],
    "controlOccupied": ["Otra vista tiene el control", "Another view has control", "Eine andere Ansicht hat die Kontrolle", "另一窗口拥有控制权", "Outra janela tem o controle"],
    "controlTransfer": ["Trasladar el control", "Transfer control", "Kontrolle übertragen", "转移控制权", "Transferir controle"],
    "controlMoved": ["El control se ha trasladado", "Control has been transferred", "Die Kontrolle wurde übertragen", "控制权已转移", "O controle foi transferido"],
    "controlDisconnected": ["Se ha perdido el control por desconexión", "Control expired after disconnection", "Die Kontrolle ist nach der Trennung abgelaufen", "断开连接后控制权已失效", "O controle expirou após a desconexão"],
    "playSessionRenew": ["Renovar sesión", "Renew session", "Sitzung verlängern", "续期", "Renovar sessão"],
    "playSessionMyGames": ["Salir a Mis partidas", "Exit to My Games", "Zu „Meine Partien“", "退出到我的对局", "Sair para Minhas partidas"],
    "returnDenied": ["Comprueba tu cuenta o vuelve desde Mis partidas.", "Check your account or return through My Games.", "Prüfe dein Konto oder kehre über „Meine Partien“ zurück.", "请检查账号或通过“我的对局”返回。", "Verifique sua conta ou volte por Minhas partidas."],
    "accountGamesEmpty": ["Todavía no tienes partidas.", "You have no games yet.", "Du hast noch keine Partien.", "你还没有对局。", "Você ainda não tem partidas."],
    "accountGameFinished": ["Finalizada", "Finished", "Beendet", "已结束", "Terminada"],
    "accountGamesFailed": ["No se pudieron cargar tus partidas.", "Your games could not be loaded.", "Deine Partien konnten nicht geladen werden.", "无法加载你的对局。", "Não foi possível carregar suas partidas."],
    "accountLogout": ["Cerrar sesión", "Sign out", "Abmelden", "退出登录", "Sair"],
    "accountLogoutFailed": ["No se pudo cerrar la sesión.", "Could not sign out.", "Die Abmeldung ist fehlgeschlagen.", "无法退出登录。", "Não foi possível sair."],
    "onlineHome": ["Volver a la portada", "Back to home", "Zur Startseite", "返回首页", "Voltar ao início"],
    "onlineInvite": ["Enlace de invitación", "Invitation link", "Einladungslink", "邀请链接", "Link de convite"],
    "onlineInvitationQuota": ["Invitaciones de este mes: {0}/{1}", "Guest invitations this month: {0}/{1}", "Gasteinladungen in diesem Monat: {0}/{1}", "本月访客邀请：{0}/{1}", "Convites deste mês: {0}/{1}"],
    "onlineInvitationLimit": ["El anfitrión ya alcanzó su límite mensual de invitaciones.", "The host has reached their monthly guest invitation limit.", "Der Gastgeber hat sein monatliches Einladungslimit erreicht.", "房主已达到本月访客邀请上限。", "O anfitrião atingiu o limite mensal de convites."],
    "onlineInvitationScenario": ["El anfitrión ya usó una invitación en este escenario durante el periodo actual.", "The host has already used a guest invitation for this scenario in the current period.", "Der Gastgeber hat in diesem Zeitraum bereits eine Gasteinladung für dieses Szenario genutzt.", "房主已在当前周期使用过此剧本的访客邀请。", "O anfitrião já usou um convite para este cenário no período atual."],
    "onlineCopy": ["Copiar invitación", "Copy invitation", "Einladung kopieren", "复制邀请", "Copiar convite"],
    "onlineCopied": ["Invitación copiada", "Invitation copied", "Einladung kopiert", "已复制邀请", "Convite copiado"],
    "onlineWait": ["Esperando al otro jugador", "Waiting for the other player", "Warte auf den anderen Spieler", "等待另一位玩家", "Aguardando o outro jogador"],
    "onlineReady": ["Listo para empezar", "Ready to start", "Startbereit", "准备就绪", "Pronto para começar"],
    "onlineUnready": ["Volver al despliegue", "Return to deployment", "Zurück zur Aufstellung", "返回部署", "Voltar à preparação"],
    "onlineReadyWait": ["Estás listo. Esperando al rival.", "You are ready. Waiting for your opponent.", "Du bist bereit. Warte auf den Gegner.", "你已准备好，等待对手。", "Você está pronto. Aguardando o adversário."],
    "onlineRivalReady": ["El rival está listo.", "Your opponent is ready.", "Der Gegner ist bereit.", "对手已准备好。", "O adversário está pronto."],
    "onlineConnecting": ["Conectando…", "Connecting…", "Verbindung wird hergestellt…", "正在连接…", "Conectando…"],
    "onlineReconnecting": ["Conexión interrumpida. Reconectando…", "Connection lost. Reconnecting…", "Verbindung verloren. Neuer Versuch…", "连接中断，正在重连…", "Conexão interrompida. Reconectando…"],
    "onlineNoSeat": ["Este navegador necesita una invitación válida.", "This browser needs a valid invitation.", "Dieser Browser benötigt eine gültige Einladung.", "此浏览器需要有效邀请。", "Este navegador precisa de um convite válido."],
    "onlineUnavailable": ["No se pudo acceder a la partida.", "Could not access the game.", "Partie nicht erreichbar.", "无法访问对局。", "Não foi possível acessar a partida."],
    "onlineRequestPause": ["Pedir pausa", "Request pause", "Pause anfragen", "请求暂停", "Pedir pausa"],
    "onlineRequestResume": ["Pedir reanudación", "Request resume", "Fortsetzung anfragen", "请求继续", "Pedir retomada"],
    "onlineAcceptPause": ["Aceptar pausa", "Accept pause", "Pause annehmen", "同意暂停", "Aceitar pausa"],
    "onlineAcceptResume": ["Aceptar reanudación", "Accept resume", "Fortsetzung annehmen", "同意继续", "Aceitar retomada"],
    "onlineWithdraw": ["Retirar solicitud", "Withdraw request", "Anfrage zurückziehen", "撤回请求", "Retirar pedido"],
    "onlinePausePending": ["Solicitud enviada al rival.", "Request sent to your opponent.", "Anfrage an den Gegner gesendet.", "请求已发送给对手。", "Pedido enviado ao adversário."],
    "onlineStateChanged": ["La partida cambió. Revisa la situación y vuelve a dar la orden.", "The game state changed. Review it and issue the order again.", "Der Spielstand hat sich geändert. Prüfe die Lage und erteile den Befehl erneut.", "对局状态已变化。请检查后重新下令。", "O estado da partida mudou. Confira a situação e envie a ordem novamente."],
    "onlineRejected": ["El servidor rechazó la orden.", "The server rejected the order.", "Der Server hat den Befehl abgelehnt.", "服务器拒绝了命令。", "O servidor rejeitou a ordem."],
    "onlineRetry": ["No se pudo comunicar con el servidor.", "Could not reach the server.", "Server nicht erreichbar.", "无法连接到服务器。", "Não foi possível contatar o servidor."],
    "onlineLinkInvalid": ["La invitación ya se usó o no es válida. Pide un enlace válido al anfitrión.", "This invitation has been used or is invalid. Ask the host for a valid link.", "Diese Einladung wurde benutzt oder ist ungültig. Bitte den Gastgeber um einen gültigen Link.", "邀请已使用或无效，请向房主索取有效链接。", "Este convite já foi usado ou é inválido. Peça um link válido ao anfitrião."],
    "newGame": ["Nueva partida", "New game", "Neue Partie", "新对局", "Nova partida"],
    "backToLobby": ["Volver a la sala de espera", "Back to lobby", "Zurück zur Lobby", "返回大厅", "Voltar à sala de espera"],
    "chooseMode": ["Modo", "Mode", "Modus", "模式", "Modo"],
    "modeAi": ["Contra la IA", "Against the AI", "Gegen die KI", "对战电脑", "Contra a IA"],
    "modePvp": ["Dos jugadores", "Two players", "Zwei Spieler", "双人对战", "Dois jogadores"],
    "modeDemo": ["Demo", "Demo", "Demo", "试玩", "Demo"],
    "modeDemoHelp": ["Escenario reducido contra la IA.", "Reduced scenario against the AI.", "Kürzeres Szenario gegen die KI.", "与电脑对战的精简剧本。", "Cenário reduzido contra a IA."],
    "editionOne": ["Edición 1", "Edition 1", "Ausgabe 1", "第 1 版", "Edição 1"],
    "speed": ["Velocidad", "Speed", "Tempo", "速度", "Velocidade"],
    "language": ["Idioma", "Language", "Sprache", "语言", "Idioma"],
    "resumeGame": ["Continuar partida", "Continue game", "Partie fortsetzen", "继续对局", "Continuar partida"],
    "deployment": ["Despliegue", "Deployment", "Aufstellung", "部署", "Posicionamento"],
    "side": ["Bando", "Side", "Seite", "阵营", "Lado"],
    "us": ["Estados Unidos", "United States", "USA", "美国", "Estados Unidos"],
    "jp": ["Japón", "Japan", "Japan", "日本", "Japão"],
    "replayClose": ["Volver al resultado", "Back to results", "Zurück zum Ergebnis", "返回战果", "Voltar ao resultado"],
    "importReplay": ["Abrir repetición de Midway", "Open Midway replay", "Midway-Wiederholung öffnen", "打开中途岛回放", "Abrir repetição de Midway"],
    "headingTitle": ["Midway 1942", "Midway 1942", "Midway 1942", "中途岛 1942", "Midway 1942"],
    "minutes": ["{0} min", "{0} min", "{0} min", "{0} 分钟", "{0} min"],
    "hours": ["{0} h", "{0} h", "{0} h", "{0} 小时", "{0} h"],
  };
  const languages = ["es", "en", "de", "zh-CN", "pt-BR"];
  const preference = "midway-language";
  let index = languages.indexOf("en");

  function setLanguage(language, save = true) {
    const next = languages.indexOf(language);
    if (next < 0) return;
    index = next;
    if (save) {
      try { localStorage.setItem(preference, language); } catch { /* File URLs may restrict storage. */ }
    }
  }

  function tr(key, ...args) {
    return catalog[key][index].replace(/\{(\d+)\}/g, (_, position) => String(args[Number(position)]));
  }

  try { setLanguage(localStorage.getItem(preference), false); } catch { /* English remains the default. */ }
  return { tr, setLanguage, getLanguage: () => languages[index] };
})();
