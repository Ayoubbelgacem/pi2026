import { Component, OnInit, OnDestroy, NgZone } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-video-room',
  templateUrl: './video-room.html',
  imports: [CommonModule],   
  styleUrls: ['./video-room.css']
})
export class VideoRoom implements OnInit, OnDestroy {

  peers: { [key: string]: RTCPeerConnection } = {};
  localStream!: MediaStream;
  ws!: WebSocket;
  wsId!: string;
  username!: string;
  
  peerNames: { [key: string]: string } = {};
  processingOffers: { [key: string]: boolean } = {};
  
  // Pour le template
  peerCount: number = 0;

  constructor(
    private route: ActivatedRoute,
    private ngZone: NgZone  // Injecter NgZone
  ) {}

  async ngOnInit() {
    const coursId = this.route.snapshot.paramMap.get('id');
    const token = localStorage.getItem('token');
    this.username = localStorage.getItem('username') || 'Moi';

    console.log('🚀 Initialisation avec username:', this.username);

    this.ws = new WebSocket(`ws://localhost:8090/room/${coursId}?token=${token}`);

    try {
      this.localStream = await navigator.mediaDevices.getUserMedia({ 
        video: true, 
        audio: true 
      });
      console.log('📹 Stream local obtenu');
      this.addVideo(this.localStream, this.username, true);
    } catch (error) {
      console.error('❌ Erreur accès caméra:', error);
    }

    this.setupWebSocket();
  }

  setupWebSocket() {
    this.ws.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data);
        console.log('📩 Message reçu:', data);

        if (data.type === 'your-id') {
          this.wsId = data.id;
          console.log('🆔 Mon ID:', this.wsId);
          return;
        }

        // IMPORTANT: Ne pas ignorer ses propres messages pour le debugging
        // if (data.id === this.wsId || data.from === this.wsId) return;

        switch (data.type) {
          case 'existing-user':
          case 'new-user':
            console.log(`👥 ${data.type}:`, data.name, data.id);
            
            this.peerNames[data.id] = data.name;
            
            // CRITIQUE: Créer la connexion peer même pour soi-même ? Non
            if (data.id !== this.wsId && !this.peers[data.id] && !this.processingOffers[data.id]) {
              console.log(`🔄 Démarrage création peer pour ${data.name}`);
              this.processingOffers[data.id] = true;
              
              // Délai plus long pour s'assurer que tout est prêt
              setTimeout(() => {
                this.createPeerAndSendOffer(data.id, data.name);
              }, 1000);
            }
            break;

          case 'offer':
            console.log('📞 Offre reçue de:', data.from, data.name);
            
            if (data.from === this.wsId) {
              console.log('⏭️ Ignorer ma propre offre');
              return;
            }
            
            this.peerNames[data.from] = data.name;
            
            // Créer la connexion peer si elle n'existe pas
            if (!this.peers[data.from]) {
              console.log('🆕 Création peer pour répondre à', data.name);
              const pc = this.createPeerConnection(data.from, data.name);
              this.peers[data.from] = pc;
              this.updatePeerCount();
            }
            
            // Traiter l'offre
            try {
              await this.peers[data.from].setRemoteDescription(new RTCSessionDescription(data.offer));
              console.log('✅ Remote description set for', data.from);
              
              const answer = await this.peers[data.from].createAnswer();
              await this.peers[data.from].setLocalDescription(answer);
              console.log('✅ Answer created for', data.from);
              
              this.ws.send(JSON.stringify({
                type: 'answer',
                target: data.from,
                answer: answer,
                name: this.username
              }));
            } catch (err) {
              console.error('❌ Erreur traitement offre:', err);
            }
            break;

          case 'answer':
            console.log('📞 Réponse reçue de:', data.from, data.name);
            
            if (data.from === this.wsId) {
              console.log('⏭️ Ignorer ma propre réponse');
              return;
            }
            
            this.peerNames[data.from] = data.name;
            
            if (this.peers[data.from]) {
              try {
                await this.peers[data.from].setRemoteDescription(new RTCSessionDescription(data.answer));
                console.log('✅ Remote description set with answer from', data.from);
              } catch (err) {
                console.error('❌ Erreur traitement answer:', err);
              }
            }
            break;

          case 'ice-candidate':
            console.log('❄️ Candidat ICE reçu de:', data.from);
            
            if (data.from !== this.wsId && this.peers[data.from]) {
              try {
                await this.peers[data.from].addIceCandidate(new RTCIceCandidate(data.candidate));
                console.log('✅ Candidat ICE ajouté pour', data.from);
              } catch (err) {
                console.error('❌ Erreur ajout candidat ICE:', err);
              }
            }
            break;
        }
      } catch (error) {
        console.error('❌ Erreur traitement message:', error);
      }
    };

    this.ws.onopen = () => {
      console.log("✅ Connecté au serveur de signalement");
    };

    this.ws.onerror = (error) => {
      console.error("❌ Erreur WebSocket:", error);
    };

    this.ws.onclose = () => {
      console.log("🔌 Connexion WebSocket fermée");
    };
  }

  async createPeerAndSendOffer(peerId: string, peerName: string) {
    try {
      console.log(`🔧 Création PeerConnection pour ${peerName} (${peerId})`);
      
      if (this.peers[peerId]) {
        console.log('⚠️ Connexion déjà existante pour', peerName);
        delete this.processingOffers[peerId];
        return;
      }

      const pc = this.createPeerConnection(peerId, peerName);
      this.peers[peerId] = pc;
      this.updatePeerCount();

      // Attendre que les tracks soient ajoutés
      await new Promise(resolve => setTimeout(resolve, 500));

      console.log('📤 Création de l\'offre pour', peerName);
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true
      });
      
      await pc.setLocalDescription(offer);
      console.log('📤 Offre créée, envoi à', peerName);

      this.ws.send(JSON.stringify({
        type: 'offer',
        target: peerId,
        offer: offer,
        name: this.username
      }));

      delete this.processingOffers[peerId];
    } catch (error) {
      console.error('❌ Erreur création offre pour', peerName, error);
      delete this.processingOffers[peerId];
    }
  }

  createPeerConnection(peerId: string, name?: string): RTCPeerConnection {
    console.log(`🛠️ Création PeerConnection pour ${name || peerId}`);
    
    const pc = new RTCPeerConnection({ 
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
      ] 
    });

    // Ajouter les tracks locaux
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        pc.addTrack(track, this.localStream);
        console.log(`📹 Track local ajouté: ${track.kind}`);
      });
    } else {
      console.error('❌ Pas de localStream disponible!');
    }

    pc.ontrack = (event) => {
      console.log(`📹 Track reçu de ${name || peerId}:`, event.track.kind);
      
      if (event.streams && event.streams[0]) {
        const displayName = name || this.peerNames[peerId] || peerId;
        console.log(`🎬 Flux reçu pour ${displayName}`);
        
        this.ngZone.run(() => {
          setTimeout(() => {
            this.addVideo(event.streams[0], displayName, false);
          }, 100);
        });
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        console.log(`❄️ Candidat ICE envoyé à ${peerId}`);
        this.ws.send(JSON.stringify({ 
          type: 'ice-candidate', 
          target: peerId, 
          candidate: event.candidate 
        }));
      }
    };

    pc.oniceconnectionstatechange = () => {
      console.log(`🔄 État ICE pour ${peerId}:`, pc.iceConnectionState);
      
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        console.log(`✅ Connexion établie avec ${name || peerId}`);
      }
      
      if (pc.iceConnectionState === 'failed') {
        console.log(`❌ Échec connexion avec ${name || peerId}, tentative de renégociation...`);
        this.attemptReconnection(peerId, name);
      }
    };

    pc.onconnectionstatechange = () => {
      console.log(`🔗 État connexion pour ${peerId}:`, pc.connectionState);
    };

    return pc;
  }

  attemptReconnection(peerId: string, name?: string) {
    if (this.peers[peerId]) {
      this.peers[peerId].close();
      delete this.peers[peerId];
      delete this.processingOffers[peerId];
      this.updatePeerCount();
      
      // Réessayer après un délai
      setTimeout(() => {
        if (this.peerNames[peerId]) {
          this.createPeerAndSendOffer(peerId, this.peerNames[peerId]);
        }
      }, 2000);
    }
  }

  updatePeerCount() {
    this.peerCount = Object.keys(this.peers).length;
    console.log('📊 Nombre de peers:', this.peerCount);
  }

  addVideo(stream: MediaStream, name: string, muted: boolean) {
    const container = document.getElementById('videoContainer');
    if (!container) return;

    // Vérifier si cette vidéo existe déjà
    const existingVideos = container.querySelectorAll('video');
    for (let i = 0; i < existingVideos.length; i++) {
      const video = existingVideos[i];
      if (video.srcObject === stream) {
        console.log('⚠️ Vidéo déjà existante, ignorée');
        return;
      }
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'video-wrapper';
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.alignItems = 'center';
    wrapper.style.margin = '10px';
    wrapper.style.backgroundColor = '#f5f5f5';
    wrapper.style.padding = '10px';
    wrapper.style.borderRadius = '10px';
    wrapper.style.boxShadow = '0 2px 5px rgba(0,0,0,0.1)';

    const video = document.createElement('video');
    video.srcObject = stream;
    video.autoplay = true;
    video.muted = muted;
    video.playsInline = true;
    video.width = 240;
    video.style.borderRadius = '8px';
    video.style.border = muted ? '3px solid #007bff' : '2px solid #ddd';
    video.style.backgroundColor = '#000';

    video.onloadedmetadata = () => {
      video.play().catch(e => console.error('Erreur play video:', e));
    };

    const label = document.createElement('span');
    label.textContent = muted ? `${name} (Moi)` : name;
    label.style.textAlign = 'center';
    label.style.marginTop = '8px';
    label.style.fontWeight = 'bold';
    label.style.color = muted ? '#007bff' : '#333';
    label.style.fontSize = '14px';

    wrapper.appendChild(video);
    wrapper.appendChild(label);
    container.appendChild(wrapper);
    
    console.log(`✅ Vidéo ajoutée pour ${name} (${muted ? 'moi' : 'autre'})`);
  }

  ngOnDestroy() {
    console.log('🧹 Nettoyage du composant');
    
    Object.values(this.peers).forEach(pc => {
      if (pc) pc.close();
    });
    
    if (this.localStream) {
      this.localStream.getTracks().forEach(track => {
        track.stop();
      });
    }
    
    if (this.ws) {
      this.ws.close();
    }
    
    const container = document.getElementById('videoContainer');
    if (container) {
      container.innerHTML = '';
    }
  }
}