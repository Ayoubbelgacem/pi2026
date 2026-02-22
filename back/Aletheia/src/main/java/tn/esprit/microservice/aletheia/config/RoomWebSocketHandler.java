package tn.esprit.microservice.aletheia.config;

import org.springframework.web.socket.*;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.security.core.userdetails.UserDetails;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

public class RoomWebSocketHandler extends TextWebSocketHandler {

    // private static final Map<Long, Set<WebSocketSession>> rooms = new HashMap<>();
    private static final Map<Long, Set<WebSocketSession>> rooms = new ConcurrentHashMap<>();
    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        Long coursId = getCoursId(session);

        rooms.putIfAbsent(coursId, ConcurrentHashMap.newKeySet());
        Set<WebSocketSession> sessions = rooms.get(coursId);

        // Récupérer le nom
        Object userAttr = session.getAttributes().get("user");
        String username = "Inconnu";
        if (userAttr instanceof UserDetails ud) {
            username = ud.getUsername();
        }

        // 🔥 1. ENVOYER SON PROPRE ID AU NOUVEAU CLIENT
        session.sendMessage(new TextMessage(
                "{\"type\":\"your-id\",\"id\":\"" + session.getId() + "\"}"
        ));

        // 🔥 2. NOTIFIER LE NOUVEAU DES UTILISATEURS EXISTANTS
        for (WebSocketSession s : sessions) {
            if (!s.getId().equals(session.getId()) && s.isOpen()) {
                String otherName = "Inconnu";
                Object otherAttr = s.getAttributes().get("user");
                if (otherAttr instanceof UserDetails ud) otherName = ud.getUsername();

                // Envoyer au NOUVEAU la liste des existants
                session.sendMessage(new TextMessage(
                        "{\"type\":\"existing-user\",\"id\":\"" + s.getId() + "\", \"name\":\"" + otherName + "\"}"
                ));

                // 🔥 3. NOTIFIER LES EXISTANTS DU NOUVEAU
                s.sendMessage(new TextMessage(
                        "{\"type\":\"new-user\",\"id\":\"" + session.getId() + "\", \"name\":\"" + username + "\"}"
                ));
            }
        }

        // 🔥 4. AJOUTER LE NOUVEAU À LA LISTE (APRÈS LES NOTIFICATIONS)
        sessions.add(session);
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {

        Long coursId = getCoursId(session);

        Set<WebSocketSession> sessions = rooms.get(coursId);

        if (sessions != null) {
            sessions.remove(session);

            if (sessions.isEmpty()) {
                rooms.remove(coursId);
            }
        }
    }


    private void broadcast(Long coursId, String message) throws Exception {
        for (WebSocketSession s : rooms.getOrDefault(coursId, new HashSet<>())) {
            if (s.isOpen()) {
                s.sendMessage(new TextMessage(message));
            }
        }
    }

    private Long getCoursId(WebSocketSession session) {
        String path = session.getUri().getPath(); // /room/5
        return Long.parseLong(path.substring(path.lastIndexOf("/") + 1));
    }

    @Override
    protected void handleTextMessage(WebSocketSession session, TextMessage message) throws Exception {
        Long coursId = getCoursId(session);
        Set<WebSocketSession> sessions = rooms.get(coursId);

        if (sessions == null) return;

        String payload = message.getPayload();
        System.out.println("📨 Message reçu: " + payload); // Log pour debug

        ObjectMapper mapper = new ObjectMapper();
        Map<String, Object> data = mapper.readValue(payload, Map.class);

        String type = (String) data.get("type");
        String target = (String) data.get("target");

        // Ajouter l'expéditeur au message
        data.put("from", session.getId());

        // Si c'est un message de type offer/answer/ice-candidate, l'envoyer à la cible
        if (target != null) {
            for (WebSocketSession s : sessions) {
                if (s.getId().equals(target) && s.isOpen()) {
                    System.out.println("📤 Envoi à " + target + ": " + type);
                    s.sendMessage(new TextMessage(mapper.writeValueAsString(data)));
                    break;
                }
            }
        } else {
            // Broadcast à tous si pas de cible (optionnel)
            for (WebSocketSession s : sessions) {
                if (!s.getId().equals(session.getId()) && s.isOpen()) {
                    s.sendMessage(new TextMessage(mapper.writeValueAsString(data)));
                }
            }
        }
    }


}
