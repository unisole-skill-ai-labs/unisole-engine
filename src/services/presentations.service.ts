import QRCode from "qrcode";
import { pool } from "../db";
import { ValidationError, NotFoundError } from "../errors";
import { presentationsRepository } from "../repositories/presentations.repository";
import { usersRepository } from "../repositories/users.repository";
import { collegesRepository } from "../repositories/colleges.repository";
import { normalizePhone, toTitleCase } from "../helpers/formatters";
import {
  NewPresentation,
  NewPresentationSession,
  Presentation,
  PresentationSession,
  PresentationLead,
} from "../db/schema";
import { UNISOLE_AI_CAMPUS_DECK_SLIDES } from "../data/aiCampusDeck.js";
import { THEOG_COLLEGE_PPT_SLIDES } from "../data/theogDeck.js";
import { SANJAULI_COLLEGE_PPT_SLIDES } from "../data/sanjauliDeck.js";
import { SUNNI_COLLEGE_PPT_SLIDES } from "../data/sunniDeck.js";
import { AI_TRAINING_ROADSHOW_DECK_SLIDES } from "../data/aiTrainingRoadshowDeck.js";
import { SEEMA_COLLEGE_ROADSHOW_DECK_SLIDES } from "../data/seemaRoadshowDeck.js";
import { VGC_MANDI_ROADSHOW_DECK_SLIDES } from "../data/vgcMandiRoadshowDeck.js";
import { ARKI_COLLEGE_ROADSHOW_DECK_SLIDES } from "../data/arkiRoadshowDeck.js";
import { broadcastSessionEnded } from "../socket/presentation.socket";

function generateSessionCode(): string {
  return Math.floor(1000 + Math.random() * 9000).toString();
}

export const presentationsService = {
  // ==================== PRESENTATION DECKS ====================
  getTemplateSlides(): any[] {
    return UNISOLE_AI_CAMPUS_DECK_SLIDES;
  },

  getTheogTemplateSlides(): any[] {
    return THEOG_COLLEGE_PPT_SLIDES;
  },

  getSanjauliTemplateSlides(): any[] {
    return SANJAULI_COLLEGE_PPT_SLIDES;
  },

  getSunniTemplateSlides(): any[] {
    return SUNNI_COLLEGE_PPT_SLIDES;
  },

  getAiTrainingRoadshowTemplateSlides(): any[] {
    return AI_TRAINING_ROADSHOW_DECK_SLIDES;
  },

  getSeemaTemplateSlides(): any[] {
    return SEEMA_COLLEGE_ROADSHOW_DECK_SLIDES;
  },

  getVgcMandiTemplateSlides(): any[] {
    return VGC_MANDI_ROADSHOW_DECK_SLIDES;
  },

  getArkiTemplateSlides(): any[] {
    return ARKI_COLLEGE_ROADSHOW_DECK_SLIDES;
  },

  async ensureFlagshipDecks(): Promise<void> {
    try {
      const existingSanjauli = await presentationsRepository.getPresentationById("pres_sanjauli_college_ppt");
      if (!existingSanjauli) {
        let sanjauliCollegeId: string | null = null;
        let sanjauliCollegeName = "Centre of Excellence Government College, Sanjauli";
        try {
          const collegesList = await collegesRepository.list();
          let sanjauliCollege = collegesList.find(
            (c) =>
              c.slug?.includes("sanjauli") ||
              c.name?.toLowerCase().includes("sanjauli")
          );
          if (!sanjauliCollege) {
            sanjauliCollege = await collegesRepository.create({
              name: "Centre of Excellence Government College, Sanjauli",
              shortName: "GDC Sanjauli",
              slug: "gdc-sanjauli",
              description: "Premier Centre of Excellence institution in Shimla offering specialized BCA and undergraduate degrees affiliated with Himachal Pradesh University.",
              isActive: true,
            });
          }
          if (sanjauliCollege) {
            sanjauliCollegeId = sanjauliCollege.id;
            sanjauliCollegeName = sanjauliCollege.name;
          }
        } catch (colErr) {
          // ignore
        }

        await presentationsRepository.createPresentation({
          id: "pres_sanjauli_college_ppt",
          collegeId: sanjauliCollegeId,
          collegeName: sanjauliCollegeName,
          title: "Sanjauli College PPT",
          description: "35-slide high-energy BCA-oriented career awareness & industrial training presentation for Centre of Excellence Govt. College Sanjauli: YOUR CAREER AFTER AI.",
          theme: "dark",
          slides: SANJAULI_COLLEGE_PPT_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: Sanjauli College PPT");
      } else {
        const firstTitle = Array.isArray(existingSanjauli.slides) ? existingSanjauli.slides[0]?.title : null;
        const currentTargetTitle = SANJAULI_COLLEGE_PPT_SLIDES[0]?.title;
        const secondTitle = Array.isArray(existingSanjauli.slides) ? existingSanjauli.slides[1]?.title : null;
        const currentSecondTitle = SANJAULI_COLLEGE_PPT_SLIDES[1]?.title;
        const slideCount = Array.isArray(existingSanjauli.slides) ? existingSanjauli.slides.length : 0;

        if (
          firstTitle !== currentTargetTitle ||
          secondTitle !== currentSecondTitle ||
          slideCount !== SANJAULI_COLLEGE_PPT_SLIDES.length
        ) {
          await presentationsRepository.updatePresentation("pres_sanjauli_college_ppt", {
            title: "Sanjauli College PPT",
            description: "35-slide high-energy BCA-oriented career awareness & industrial training presentation for Centre of Excellence Govt. College Sanjauli: YOUR CAREER AFTER AI.",
            slides: SANJAULI_COLLEGE_PPT_SLIDES,
          });
          console.log(`[Presentations] Auto-synced Sanjauli College PPT to latest ${SANJAULI_COLLEGE_PPT_SLIDES.length} master slides.`);
        }
      }

      try {
        await pool.query(`
          UPDATE presentations
          SET college_name = 'Atal Bihari Vajpayee Govt Degree College, Sunni',
              college_id = (SELECT id FROM colleges WHERE slug = 'gdc-sunni' OR name ILIKE '%Sunni%' LIMIT 1),
              title = 'Atal Bihari Vajpayee Govt Degree College Sunni PPT'
          WHERE id = 'pres_sunni_college_ppt' AND (college_name ILIKE '%Bilaspur%' OR title ILIKE '%Bilaspur%');

          -- Ensure PG Govt College Bilaspur exists and is distinct from Hydro Engineering College Bandla
          INSERT INTO colleges (name, short_name, slug, description, is_active)
          VALUES ('PG Govt College Bilaspur', 'PG GDC Bilaspur', 'pg-govt-college-bilaspur', 'Post Graduate Government College Bilaspur, Himachal Pradesh.', TRUE)
          ON CONFLICT (slug) DO UPDATE
          SET name = 'PG Govt College Bilaspur', short_name = 'PG GDC Bilaspur', is_active = TRUE;

          UPDATE presentations
          SET college_name = 'PG Govt College Bilaspur',
              college_id = (SELECT id FROM colleges WHERE slug = 'pg-govt-college-bilaspur' LIMIT 1),
              title = 'AI Training Program Roadshow'
          WHERE id = 'pres_ai_training_roadshow';

          UPDATE presentation_sessions
          SET college_name = 'PG Govt College Bilaspur',
              college_id = (SELECT id FROM colleges WHERE slug = 'pg-govt-college-bilaspur' LIMIT 1)
          WHERE presentation_id = 'pres_ai_training_roadshow';
        `);
      } catch (cleanupErr) {
        // ignore
      }

      const existingSunni = await presentationsRepository.getPresentationById("pres_sunni_college_ppt");
      let sunniCollegeId: string | null = null;
      let sunniCollegeName = "Atal Bihari Vajpayee Govt Degree College, Sunni";
      try {
        const collegesList = await collegesRepository.list();
        let sunniCollege = collegesList.find(
          (c) =>
            c.slug?.includes("sunni") ||
            c.name?.toLowerCase().includes("sunni")
        );
        if (!sunniCollege) {
          sunniCollege = await collegesRepository.create({
            name: "Atal Bihari Vajpayee Govt Degree College, Sunni",
            shortName: "ABV GDC Sunni",
            slug: "gdc-sunni",
            description: "Premier government degree college in Sunni, Shimla offering undergraduate programs across Arts, Commerce, Science, and Computer Applications affiliated with Himachal Pradesh University.",
            isActive: true,
          });
        }
        if (sunniCollege) {
          sunniCollegeId = sunniCollege.id;
          sunniCollegeName = sunniCollege.name;
        }
      } catch (colErr) {
        // ignore
      }

      if (!existingSunni) {
        await presentationsRepository.createPresentation({
          id: "pres_sunni_college_ppt",
          collegeId: sunniCollegeId,
          collegeName: sunniCollegeName,
          title: "Atal Bihari Vajpayee Govt Degree College Sunni PPT",
          description: "37-slide mobile-first career awareness & industrial training presentation for ABV Govt Degree College Sunni featuring AI History, AlphaFold Protein Folding, Math Reinvention, Fresher Hiring Collapse (6L to 2.5L), Cheap vs Valuable Skills, Stream-Specific Roles, and the 5-Step Action Playbook.",
          theme: "dark",
          slides: SUNNI_COLLEGE_PPT_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: Sunni College PPT");
      } else {
        const existingJson = JSON.stringify(existingSunni.slides || []);
        const targetJson = JSON.stringify(SUNNI_COLLEGE_PPT_SLIDES);

        if (
          existingSunni.collegeName !== sunniCollegeName ||
          existingSunni.collegeId !== sunniCollegeId ||
          existingSunni.title !== "Atal Bihari Vajpayee Govt Degree College Sunni PPT" ||
          existingJson !== targetJson
        ) {
          await presentationsRepository.updatePresentation("pres_sunni_college_ppt", {
            title: "Atal Bihari Vajpayee Govt Degree College Sunni PPT",
            collegeId: sunniCollegeId,
            collegeName: sunniCollegeName,
            description: "37-slide mobile-first career awareness & industrial training presentation for ABV Govt Degree College Sunni featuring AI History, AlphaFold Protein Folding, Math Reinvention, Fresher Hiring Collapse (6L to 2.5L), Cheap vs Valuable Skills, Stream-Specific Roles, and the 5-Step Action Playbook.",
            slides: SUNNI_COLLEGE_PPT_SLIDES,
          });
          console.log(`[Presentations] Auto-synced Sunni College PPT to latest ${SUNNI_COLLEGE_PPT_SLIDES.length} master slides.`);
        }
      }

      const existingRoadshow = await presentationsRepository.getPresentationById("pres_ai_training_roadshow");
      let roadshowCollegeId: string | null = null;
      let roadshowCollegeName = "PG Govt College Bilaspur";
      try {
        const collegesList = await collegesRepository.list();
        let bilaspurCollege = collegesList.find(
          (c) =>
            c.slug === "pg-govt-college-bilaspur" ||
            c.slug === "pg-gdc-bilaspur" ||
            (c.name?.toLowerCase().includes("pg govt") && c.name?.toLowerCase().includes("bilaspur") && !c.name?.toLowerCase().includes("hydro"))
        );
        if (!bilaspurCollege) {
          bilaspurCollege = await collegesRepository.create({
            name: "PG Govt College Bilaspur",
            shortName: "PG GDC Bilaspur",
            slug: "pg-govt-college-bilaspur",
            description: "Post Graduate Government College Bilaspur, Himachal Pradesh.",
            isActive: true,
          });
        } else if (bilaspurCollege.name !== "PG Govt College Bilaspur" || bilaspurCollege.slug !== "pg-govt-college-bilaspur") {
          try {
            await pool.query(
              `UPDATE colleges
               SET name = 'PG Govt College Bilaspur',
                   short_name = 'PG GDC Bilaspur',
                   slug = 'pg-govt-college-bilaspur'
               WHERE id = $1`,
              [bilaspurCollege.id]
            );
            bilaspurCollege.name = "PG Govt College Bilaspur";
            bilaspurCollege.slug = "pg-govt-college-bilaspur";
          } catch (upErr) {}
        }

        if (bilaspurCollege) {
          roadshowCollegeId = bilaspurCollege.id;
          roadshowCollegeName = "PG Govt College Bilaspur";

          // Ensure default degree branches exist for PG Govt College Bilaspur
          try {
            const defaultBranches = [
              { name: "Bachelor of Computer Applications (BCA)", code: "BCA" },
              { name: "B.Sc (Non-Medical)", code: "BSC_NM" },
              { name: "B.Sc (Medical)", code: "BSC_MED" },
              { name: "Bachelor of Commerce (B.Com)", code: "BCOM" },
              { name: "Bachelor of Arts (B.A.)", code: "BA" },
              { name: "Post Graduate Diploma in Computer Applications (PGDCA)", code: "PGDCA" },
              { name: "Other", code: "OTHER" },
            ];
            for (const br of defaultBranches) {
              await pool.query(
                `INSERT INTO college_branches (college_id, name, code)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (college_id, code) DO NOTHING`,
                [bilaspurCollege.id, br.name, br.code]
              );
            }
          } catch (brErr) {
            // ignore branch seed error
          }
        }
      } catch (colErr) {
        // ignore
      }

      if (!existingRoadshow) {
        await presentationsRepository.createPresentation({
          id: "pres_ai_training_roadshow",
          collegeId: roadshowCollegeId,
          collegeName: roadshowCollegeName,
          title: "AI Training Program Roadshow",
          description: "27-slide industrial training cum internship roadshow presentation featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
          theme: "dark",
          slides: AI_TRAINING_ROADSHOW_DECK_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: AI Training Program Roadshow");
      } else {
        const existingJson = JSON.stringify(existingRoadshow.slides || []);
        const targetJson = JSON.stringify(AI_TRAINING_ROADSHOW_DECK_SLIDES);

        if (
          existingRoadshow.collegeName !== roadshowCollegeName ||
          existingRoadshow.collegeId !== roadshowCollegeId ||
          existingRoadshow.title !== "AI Training Program Roadshow" ||
          existingJson !== targetJson
        ) {
          await presentationsRepository.updatePresentation("pres_ai_training_roadshow", {
            title: "AI Training Program Roadshow",
            collegeId: roadshowCollegeId,
            collegeName: roadshowCollegeName,
            description: "27-slide industrial training cum internship roadshow presentation featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
            slides: AI_TRAINING_ROADSHOW_DECK_SLIDES,
          });
          console.log(`[Presentations] Auto-synced AI Training Program Roadshow (collegeName: ${roadshowCollegeName})`);
        }
      }

      // -------------------------------------------------------------
      // 4. M.L.S.M. College Sundernagar — AI Training Program Roadshow Deck
      // -------------------------------------------------------------
      const existingMlsmRoadshow = await presentationsRepository.getPresentationById("pres_mlsm_sundernagar_roadshow");
      let mlsmCollegeId: string | null = null;
      let mlsmCollegeName = "M.L.S.M. College Sundernagar";
      try {
        const collegesList = await collegesRepository.list();
        let mlsmCollege = collegesList.find(
          (c) =>
            c.slug === "mlsm-college-sundernagar" ||
            c.slug === "mlsm-sundernagar" ||
            (c.name?.toLowerCase().includes("mlsm") || c.name?.toLowerCase().includes("m.l.s.m") || c.name?.toLowerCase().includes("sundernagar"))
        );
        if (!mlsmCollege) {
          mlsmCollege = await collegesRepository.create({
            name: "M.L.S.M. College Sundernagar",
            shortName: "MLSM College Sundernagar",
            slug: "mlsm-college-sundernagar",
            description: "Maharaja Laxman Sen Memorial (M.L.S.M.) College, Sundernagar, District Mandi, Himachal Pradesh.",
            isActive: true,
          });
        }

        if (mlsmCollege) {
          mlsmCollegeId = mlsmCollege.id;
          mlsmCollegeName = mlsmCollege.name;

          // Ensure default branches exist
          try {
            const defaultBranches = [
              { name: "Bachelor of Computer Applications (BCA)", code: "BCA" },
              { name: "B.Sc (Computer Science / Non-Medical)", code: "BSC_NM" },
              { name: "B.Sc (Medical)", code: "BSC_MED" },
              { name: "Bachelor of Commerce (B.Com)", code: "BCOM" },
              { name: "Bachelor of Arts (B.A.)", code: "BA" },
              { name: "Bachelor of Business Administration (BBA)", code: "BBA" },
              { name: "Post Graduate Diploma in Computer Applications (PGDCA)", code: "PGDCA" },
              { name: "Other", code: "OTHER" },
            ];
            for (const br of defaultBranches) {
              await pool.query(
                `INSERT INTO college_branches (college_id, name, code)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (college_id, code) DO NOTHING`,
                [mlsmCollege.id, br.name, br.code]
              );
            }
          } catch (brErr) {
            // ignore
          }
        }
      } catch (colErr) {
        // ignore
      }

      if (!existingMlsmRoadshow) {
        await presentationsRepository.createPresentation({
          id: "pres_mlsm_sundernagar_roadshow",
          collegeId: mlsmCollegeId,
          collegeName: mlsmCollegeName,
          title: "AI Training Program Roadshow",
          description: "27-slide industrial training cum internship roadshow presentation for M.L.S.M. College Sundernagar featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
          theme: "dark",
          slides: AI_TRAINING_ROADSHOW_DECK_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: AI Training Program Roadshow (MLSM College Sundernagar)");
      } else {
        const existingJson = JSON.stringify(existingMlsmRoadshow.slides || []);
        const targetJson = JSON.stringify(AI_TRAINING_ROADSHOW_DECK_SLIDES);

        if (
          existingMlsmRoadshow.collegeName !== mlsmCollegeName ||
          existingMlsmRoadshow.collegeId !== mlsmCollegeId ||
          existingMlsmRoadshow.title !== "AI Training Program Roadshow" ||
          existingJson !== targetJson
        ) {
          await presentationsRepository.updatePresentation("pres_mlsm_sundernagar_roadshow", {
            title: "AI Training Program Roadshow",
            collegeId: mlsmCollegeId,
            collegeName: mlsmCollegeName,
            description: "27-slide industrial training cum internship roadshow presentation for M.L.S.M. College Sundernagar featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
            slides: AI_TRAINING_ROADSHOW_DECK_SLIDES,
          });
          console.log(`[Presentations] Auto-synced AI Training Program Roadshow (MLSM College Sundernagar)`);
        }
      }

      // -------------------------------------------------------------
      // 5. Govt College Seema (Rohru) — AI Training Program Roadshow Deck
      // -------------------------------------------------------------
      const existingSeemaRoadshow = await presentationsRepository.getPresentationById("pres_seema_rohru_roadshow");
      let seemaCollegeId: string | null = null;
      let seemaCollegeName = "Govt College Seema (Rohru)";
      try {
        const collegesList = await collegesRepository.list();
        let seemaCollege = collegesList.find(
          (c) =>
            c.slug === "govt-college-seema-rohru" ||
            c.slug === "gc-seema-rohru" ||
            (c.name?.toLowerCase().includes("seema") || c.name?.toLowerCase().includes("rohru"))
        );
        if (!seemaCollege) {
          seemaCollege = await collegesRepository.create({
            name: "Govt College Seema (Rohru)",
            shortName: "GC Seema (Rohru)",
            slug: "govt-college-seema-rohru",
            description: "Government College Seema (Rohru), Shimla District, Himachal Pradesh.",
            isActive: true,
          });
        }

        if (seemaCollege) {
          seemaCollegeId = seemaCollege.id;
          seemaCollegeName = seemaCollege.name;

          // Ensure default branches exist
          try {
            const defaultBranches = [
              { name: "Bachelor of Computer Applications (BCA)", code: "BCA" },
              { name: "B.Sc (Computer Science / Non-Medical)", code: "BSC_NM" },
              { name: "B.Sc (Medical)", code: "BSC_MED" },
              { name: "Bachelor of Commerce (B.Com)", code: "BCOM" },
              { name: "Bachelor of Arts (B.A.)", code: "BA" },
              { name: "Bachelor of Business Administration (BBA)", code: "BBA" },
              { name: "Post Graduate Diploma in Computer Applications (PGDCA)", code: "PGDCA" },
              { name: "Other", code: "OTHER" },
            ];
            for (const br of defaultBranches) {
              await pool.query(
                `INSERT INTO college_branches (college_id, name, code)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (college_id, code) DO NOTHING`,
                [seemaCollege.id, br.name, br.code]
              );
            }
          } catch (brErr) {
            // ignore
          }
        }
      } catch (colErr) {
        // ignore
      }

      if (!existingSeemaRoadshow) {
        await presentationsRepository.createPresentation({
          id: "pres_seema_rohru_roadshow",
          collegeId: seemaCollegeId,
          collegeName: seemaCollegeName,
          title: "AI Training Program Roadshow",
          description: "27-slide industrial training cum internship roadshow presentation for Govt College Seema (Rohru) featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
          theme: "dark",
          slides: SEEMA_COLLEGE_ROADSHOW_DECK_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: AI Training Program Roadshow (Govt College Seema (Rohru))");
      } else {
        const existingJson = JSON.stringify(existingSeemaRoadshow.slides || []);
        const targetJson = JSON.stringify(SEEMA_COLLEGE_ROADSHOW_DECK_SLIDES);

        if (
          existingSeemaRoadshow.collegeName !== seemaCollegeName ||
          existingSeemaRoadshow.collegeId !== seemaCollegeId ||
          existingSeemaRoadshow.title !== "AI Training Program Roadshow" ||
          existingJson !== targetJson
        ) {
          await presentationsRepository.updatePresentation("pres_seema_rohru_roadshow", {
            title: "AI Training Program Roadshow",
            collegeId: seemaCollegeId,
            collegeName: seemaCollegeName,
            description: "27-slide industrial training cum internship roadshow presentation for Govt College Seema (Rohru) featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
            slides: SEEMA_COLLEGE_ROADSHOW_DECK_SLIDES,
          });
          console.log(`[Presentations] Auto-synced AI Training Program Roadshow (Govt College Seema (Rohru))`);
        }
      }

      // -------------------------------------------------------------
      // 6. Vallabh Government College Mandi (VGC Mandi) — AI Training Program Roadshow Deck
      // -------------------------------------------------------------
      const existingVgcMandiRoadshow = await presentationsRepository.getPresentationById("pres_vgc_mandi_roadshow");
      let vgcMandiCollegeId: string | null = null;
      let vgcMandiCollegeName = "Vallabh Government College Mandi";
      try {
        const collegesList = await collegesRepository.list();
        let vgcMandiCollege = collegesList.find(
          (c) =>
            c.slug === "vgc-mandi" ||
            c.slug === "vallabh-govt-college-mandi" ||
            c.slug === "govt-college-mandi" ||
            ((c.name?.toLowerCase().includes("mandi") || c.slug?.toLowerCase().includes("mandi")) &&
             (c.name?.toLowerCase().includes("vallabh") || c.name?.toLowerCase().includes("vgc") || c.name?.toLowerCase().includes("govt") || c.name?.toLowerCase().includes("government") || c.slug?.toLowerCase().includes("vallabh") || c.slug?.toLowerCase().includes("vgc")))
        );
        if (!vgcMandiCollege) {
          vgcMandiCollege = await collegesRepository.create({
            name: "Vallabh Government College Mandi",
            shortName: "VGC Mandi",
            slug: "vgc-mandi",
            description: "Vallabh Government College Mandi (VGC Mandi), Mandi District, Himachal Pradesh.",
            isActive: true,
          });
        }

        if (vgcMandiCollege) {
          vgcMandiCollegeId = vgcMandiCollege.id;
          vgcMandiCollegeName = vgcMandiCollege.name;

          // Ensure default branches exist
          try {
            const defaultBranches = [
              { name: "Bachelor of Computer Applications (BCA)", code: "BCA" },
              { name: "B.Sc (Computer Science / Non-Medical)", code: "BSC_NM" },
              { name: "B.Sc (Medical)", code: "BSC_MED" },
              { name: "Bachelor of Commerce (B.Com)", code: "BCOM" },
              { name: "Bachelor of Arts (B.A.)", code: "BA" },
              { name: "Bachelor of Business Administration (BBA)", code: "BBA" },
              { name: "Post Graduate Diploma in Computer Applications (PGDCA)", code: "PGDCA" },
              { name: "Other", code: "OTHER" },
            ];
            for (const br of defaultBranches) {
              await pool.query(
                `INSERT INTO college_branches (college_id, name, code)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (college_id, code) DO NOTHING`,
                [vgcMandiCollege.id, br.name, br.code]
              );
            }
          } catch (brErr) {
            // ignore
          }
        }
      } catch (colErr) {
        // ignore
      }

      if (!existingVgcMandiRoadshow) {
        await presentationsRepository.createPresentation({
          id: "pres_vgc_mandi_roadshow",
          collegeId: vgcMandiCollegeId,
          collegeName: vgcMandiCollegeName,
          title: "AI Training Program Roadshow",
          description: "27-slide industrial training cum internship roadshow presentation for Vallabh Government College Mandi (VGC Mandi) featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
          theme: "dark",
          slides: VGC_MANDI_ROADSHOW_DECK_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: AI Training Program Roadshow (Vallabh Government College Mandi)");
      } else {
        const existingJson = JSON.stringify(existingVgcMandiRoadshow.slides || []);
        const targetJson = JSON.stringify(VGC_MANDI_ROADSHOW_DECK_SLIDES);

        if (
          existingVgcMandiRoadshow.collegeName !== vgcMandiCollegeName ||
          existingVgcMandiRoadshow.collegeId !== vgcMandiCollegeId ||
          existingVgcMandiRoadshow.title !== "AI Training Program Roadshow" ||
          existingJson !== targetJson
        ) {
          await presentationsRepository.updatePresentation("pres_vgc_mandi_roadshow", {
            title: "AI Training Program Roadshow",
            collegeId: vgcMandiCollegeId,
            collegeName: vgcMandiCollegeName,
            description: "27-slide industrial training cum internship roadshow presentation for Vallabh Government College Mandi (VGC Mandi) featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
            slides: VGC_MANDI_ROADSHOW_DECK_SLIDES,
          });
          console.log(`[Presentations] Auto-synced AI Training Program Roadshow (Vallabh Government College Mandi)`);
        }
      }

      // -------------------------------------------------------------
      // 7. Government College Arki — AI Training Program Roadshow Deck
      // -------------------------------------------------------------
      const existingArkiRoadshow = await presentationsRepository.getPresentationById("pres_arki_roadshow");
      let arkiCollegeId: string | null = null;
      let arkiCollegeName = "Government College Arki";
      try {
        const collegesList = await collegesRepository.list();
        let arkiCollege = collegesList.find(
          (c) =>
            c.slug === "govt-college-arki" ||
            c.slug === "government-college-arki" ||
            c.slug === "gc-arki" ||
            c.name?.toLowerCase().includes("arki") ||
            c.slug?.toLowerCase().includes("arki")
        );
        if (!arkiCollege) {
          arkiCollege = await collegesRepository.create({
            name: "Government College Arki",
            shortName: "GC Arki",
            slug: "govt-college-arki",
            description: "Government College Arki, Solan District, Himachal Pradesh.",
            isActive: true,
          });
        }

        if (arkiCollege) {
          arkiCollegeId = arkiCollege.id;
          arkiCollegeName = arkiCollege.name;

          // Ensure default branches exist
          try {
            const defaultBranches = [
              { name: "Bachelor of Computer Applications (BCA)", code: "BCA" },
              { name: "B.Sc (Computer Science / Non-Medical)", code: "BSC_NM" },
              { name: "B.Sc (Medical)", code: "BSC_MED" },
              { name: "Bachelor of Commerce (B.Com)", code: "BCOM" },
              { name: "Bachelor of Arts (B.A.)", code: "BA" },
              { name: "Bachelor of Business Administration (BBA)", code: "BBA" },
              { name: "Post Graduate Diploma in Computer Applications (PGDCA)", code: "PGDCA" },
              { name: "Other", code: "OTHER" },
            ];
            for (const br of defaultBranches) {
              await pool.query(
                `INSERT INTO college_branches (college_id, name, code)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (college_id, code) DO NOTHING`,
                [arkiCollege.id, br.name, br.code]
              );
            }
          } catch (brErr) {
            // ignore
          }
        }
      } catch (colErr) {
        // ignore
      }

      if (!existingArkiRoadshow) {
        await presentationsRepository.createPresentation({
          id: "pres_arki_roadshow",
          collegeId: arkiCollegeId,
          collegeName: arkiCollegeName,
          title: "AI Training Program Roadshow",
          description: "27-slide industrial training cum internship roadshow presentation for Government College Arki featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
          theme: "dark",
          slides: ARKI_COLLEGE_ROADSHOW_DECK_SLIDES,
          isActive: true,
        });
        console.log("[Presentations] Auto-seeded flagship deck: AI Training Program Roadshow (Government College Arki)");
      } else {
        const existingJson = JSON.stringify(existingArkiRoadshow.slides || []);
        const targetJson = JSON.stringify(ARKI_COLLEGE_ROADSHOW_DECK_SLIDES);

        if (
          existingArkiRoadshow.collegeName !== arkiCollegeName ||
          existingArkiRoadshow.collegeId !== arkiCollegeId ||
          existingArkiRoadshow.title !== "AI Training Program Roadshow" ||
          existingJson !== targetJson
        ) {
          await presentationsRepository.updatePresentation("pres_arki_roadshow", {
            title: "AI Training Program Roadshow",
            collegeId: arkiCollegeId,
            collegeName: arkiCollegeName,
            description: "27-slide industrial training cum internship roadshow presentation for Government College Arki featuring Ajay Mokta, leadership team, 90s vs 20s environment shift, 570M private job landscape, career capital, 7-stage product development cycle, cheap vs valuable skills, 100-to-4 hiring funnel, and Agentic AI boom.",
            slides: ARKI_COLLEGE_ROADSHOW_DECK_SLIDES,
          });
          console.log(`[Presentations] Auto-synced AI Training Program Roadshow (Government College Arki)`);
        }
      }
    } catch (err) {
      console.warn("[Presentations] Could not auto-sync flagship decks:", err);
    }
  },

  async list(collegeId?: string): Promise<Presentation[]> {
    await this.ensureFlagshipDecks();
    return presentationsRepository.listPresentations(collegeId);
  },

  async getById(id: string): Promise<Presentation> {
    if (
      id === "pres_sanjauli_college_ppt" ||
      id === "pres_sunni_college_ppt" ||
      id === "pres_ai_training_roadshow" ||
      id === "pres_mlsm_sundernagar_roadshow" ||
      id === "pres_seema_rohru_roadshow" ||
      id === "pres_vgc_mandi_roadshow" ||
      id === "pres_arki_roadshow"
    ) {
      await this.ensureFlagshipDecks();
    }
    const presentation = await presentationsRepository.getPresentationById(id);
    if (!presentation) {
      throw new NotFoundError("Presentation not found");
    }
    return presentation;
  },

  async create(data: {
    title: string;
    collegeId: string;
    description?: string;
    theme?: string;
    slides?: any[];
    createdById?: string;
  }): Promise<Presentation> {
    if (!data.title || !data.title.trim()) {
      throw new ValidationError("Title is required");
    }
    if (!data.collegeId || !data.collegeId.trim()) {
      throw new ValidationError("College is required. Presentations must belong to a college.");
    }

    const college = await collegesRepository.getById(data.collegeId.trim());
    if (!college) {
      throw new NotFoundError("Selected university/college not found");
    }

    const isSanjauli =
      data.title.toLowerCase().includes("sanjauli") ||
      college.name.toLowerCase().includes("sanjauli") ||
      college.slug.toLowerCase().includes("sanjauli");

    const isTheog =
      data.title.toLowerCase().includes("theog") ||
      college.name.toLowerCase().includes("theog") ||
      college.slug.toLowerCase().includes("theog");

    const isSunni =
      data.title.toLowerCase().includes("sunni") ||
      college.name.toLowerCase().includes("sunni") ||
      college.slug.toLowerCase().includes("sunni");

    const isSeema =
      data.title.toLowerCase().includes("seema") ||
      data.title.toLowerCase().includes("rohru") ||
      college.name.toLowerCase().includes("seema") ||
      college.name.toLowerCase().includes("rohru") ||
      college.slug.toLowerCase().includes("seema") ||
      college.slug.toLowerCase().includes("rohru");

    const isVgcMandi =
      data.title.toLowerCase().includes("vgc") ||
      data.title.toLowerCase().includes("mandi") ||
      college.name.toLowerCase().includes("vgc") ||
      college.name.toLowerCase().includes("mandi") ||
      college.slug.toLowerCase().includes("vgc") ||
      college.slug.toLowerCase().includes("mandi");

    const isArki =
      data.title.toLowerCase().includes("arki") ||
      college.name.toLowerCase().includes("arki") ||
      college.slug.toLowerCase().includes("arki");

    const defaultSlides =
      data.slides && data.slides.length > 0
        ? data.slides
        : isArki
        ? ARKI_COLLEGE_ROADSHOW_DECK_SLIDES
        : isVgcMandi
        ? VGC_MANDI_ROADSHOW_DECK_SLIDES
        : isSeema
        ? SEEMA_COLLEGE_ROADSHOW_DECK_SLIDES
        : isSanjauli
        ? SANJAULI_COLLEGE_PPT_SLIDES
        : isTheog
        ? THEOG_COLLEGE_PPT_SLIDES
        : isSunni
        ? SUNNI_COLLEGE_PPT_SLIDES
        : UNISOLE_AI_CAMPUS_DECK_SLIDES;

    return presentationsRepository.createPresentation({
      title: data.title.trim(),
      collegeId: college.id,
      collegeName: college.name,
      description: data.description ?? "",
      theme: data.theme ?? "dark",
      slides: defaultSlides,
      createdById: data.createdById ?? null,
      isActive: true,
    });
  },

  async update(
    id: string,
    data: {
      title?: string;
      collegeId?: string;
      description?: string;
      theme?: string;
      slides?: any[];
      isActive?: boolean;
    }
  ): Promise<Presentation> {
    const existing = await presentationsRepository.getPresentationById(id);
    if (!existing) {
      throw new NotFoundError("Presentation not found");
    }

    let collegeName = undefined;
    if (data.collegeId) {
      const college = await collegesRepository.getById(data.collegeId.trim());
      if (college) {
        collegeName = college.name;
      }
    }

    const updated = await presentationsRepository.updatePresentation(id, {
      ...data,
      title: data.title !== undefined ? data.title.trim() : undefined,
      collegeId: data.collegeId ? data.collegeId.trim() : undefined,
      collegeName,
    });

    if (!updated) throw new NotFoundError("Failed to update presentation");
    return updated;
  },

  async remove(id: string): Promise<{ success: boolean }> {
    const existing = await presentationsRepository.getPresentationById(id);
    if (!existing) {
      throw new NotFoundError("Presentation not found");
    }
    await presentationsRepository.removePresentation(id);
    return { success: true };
  },

  // ==================== LIVE SESSIONS ====================
  async listSessions(presentationId?: string): Promise<PresentationSession[]> {
    return presentationsRepository.listSessions(presentationId);
  },

  async getSessionById(id: string): Promise<PresentationSession> {
    const session = await presentationsRepository.getSessionById(id);
    if (!session) throw new NotFoundError("Session not found");
    return session;
  },

  async getSessionByCode(sessionCode: string): Promise<{
    session: PresentationSession;
    presentation: Presentation;
    collegeBranches: any[];
  }> {
    const cleanCode = sessionCode.trim().toUpperCase();
    const session = await presentationsRepository.getSessionByCode(cleanCode);
    if (!session) {
      throw new NotFoundError(`Session with code "${cleanCode}" not found`);
    }

    const presentation = await presentationsRepository.getPresentationById(
      session.presentationId
    );
    if (!presentation) {
      throw new NotFoundError("Associated presentation not found");
    }

    let collegeBranches: any[] = [];
    const targetCollegeId = session.collegeId || presentation.collegeId;
    if (targetCollegeId) {
      collegeBranches = await collegesRepository.getCollegeBranches(
        targetCollegeId
      );
    }

    return { session, presentation, collegeBranches };
  },

  async launchSession(
    presentationId: string,
    data: {
      collegeId?: string;
      customCode?: string;
      clientBaseUrl?: string;
    }
  ): Promise<{
    session: PresentationSession;
    qrCodeDataUrl: string;
    joinUrl: string;
  }> {
    const presentation = await presentationsRepository.getPresentationById(
      presentationId
    );
    if (!presentation) throw new NotFoundError("Presentation not found");

    const resolvedCollegeId = presentation.collegeId || data.collegeId;
    if (!resolvedCollegeId) {
      throw new ValidationError("College is required. Presentation sessions must belong to a college.");
    }
    const college = await collegesRepository.getById(resolvedCollegeId);
    if (!college) {
      throw new NotFoundError("Associated university/college not found");
    }
    const collegeName = college.name;

    // Determine code
    let code = data.customCode
      ? data.customCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "")
      : generateSessionCode();

    // Check if code exists, regenerate if collided
    let existing = await presentationsRepository.getSessionByCode(code);
    while (existing) {
      code = generateSessionCode();
      existing = await presentationsRepository.getSessionByCode(code);
    }

    const session = await presentationsRepository.createSession({
      presentationId,
      collegeId: resolvedCollegeId,
      collegeName,
      sessionCode: code,
      status: "LIVE",
      currentSlideIndex: 0,
      isQuizActive: false,
      isAnswerRevealed: false,
      isLeaderboardActive: false,
      quizTimeLimit: 30,
      activeAttendeesCount: 0,
      startedAt: new Date().toISOString(),
    });

    const seoBaseUrl =
      data.clientBaseUrl ||
      process.env.SEO_URL ||
      process.env.CLIENT_URL ||
      "https://unisole.org";
    const joinUrl = `${seoBaseUrl.replace(/\/+$/, "")}/live/${code}`;
    const qrCodeDataUrl = await QRCode.toDataURL(joinUrl, {
      width: 400,
      margin: 2,
      color: {
        dark: "#000000",
        light: "#ffffff",
      },
    });

    return {
      session,
      qrCodeDataUrl,
      joinUrl,
    };
  },

  async updateSessionStatus(
    sessionId: string,
    status: "DRAFT" | "LIVE" | "PAUSED" | "ENDED"
  ): Promise<PresentationSession> {
    const session = await presentationsRepository.getSessionById(sessionId);
    if (!session) throw new NotFoundError("Session not found");

    const payload: Partial<PresentationSession> = { status };
    if (status === "ENDED") {
      payload.endedAt = new Date().toISOString();
      if (session.sessionCode) {
        broadcastSessionEnded(session.sessionCode, sessionId);
      }
    }

    const updated = await presentationsRepository.updateSession(
      sessionId,
      payload
    );
    if (!updated) throw new NotFoundError("Failed to update session");
    return updated;
  },

  async removeSession(sessionId: string): Promise<{ success: boolean; id: string }> {
    const session = await presentationsRepository.getSessionById(sessionId);
    if (!session) throw new NotFoundError("Session not found");

    const deleted = await presentationsRepository.removeSession(sessionId);
    if (!deleted) throw new NotFoundError("Failed to delete session");
    return { success: true, id: sessionId };
  },

  // ==================== FAST-PASS LEAD ONBOARDING ====================
  async joinSessionExpress(
    sessionCode: string,
    body: {
      name: string;
      phone: string;
      email?: string;
      branch?: string;
      yearOfStudy?: string;
      userId?: string;
    }
  ): Promise<{
    lead: PresentationLead;
    session: PresentationSession;
    presentation: Presentation;
  }> {
    const { session, presentation } = await this.getSessionByCode(sessionCode);

    if (!body.name || !body.name.trim()) {
      throw new ValidationError("Your name is required");
    }
    if (!body.phone) {
      throw new ValidationError("WhatsApp mobile number is required");
    }

    const normalizedPhone = normalizePhone(body.phone);
    if (!normalizedPhone) {
      throw new ValidationError("Please provide a valid 10-digit mobile number");
    }

    const formattedName = toTitleCase(body.name);
    const resolvedBranch = body.branch ? body.branch.trim() : null;
    const resolvedYear = body.yearOfStudy ? body.yearOfStudy.trim() : null;

    // Find or create student user
    let user = await usersRepository.getByPhone(normalizedPhone);
    if (!user && body.userId) {
      user = await usersRepository.getById(body.userId);
    }

    if (!user) {
      user = await usersRepository.create({
        phone: normalizedPhone,
        name: formattedName,
        role: "STUDENT",
        collegeId: session.collegeId ?? null,
        collegeName: session.collegeName ?? null,
        branch: resolvedBranch,
        isActive: true,
        signupSource: "SESSION_QR",
        signupSessionCode: session.sessionCode,
        signupCollegeId: session.collegeId ?? null,
        signupCollegeName: session.collegeName ?? null,
      });
    } else {
      const updates: any = {};
      if (!user.collegeId && session.collegeId) updates.collegeId = session.collegeId;
      if (!user.collegeName && session.collegeName) updates.collegeName = session.collegeName;
      if (!user.signupSource || user.signupSource === "NON_PAMPHLET") {
        updates.signupSource = "SESSION_QR";
      }
      if (!user.signupSessionCode && session.sessionCode) {
        updates.signupSessionCode = session.sessionCode;
      }
      if (!user.signupCollegeId && session.collegeId) {
        updates.signupCollegeId = session.collegeId;
      }
      if (!user.signupCollegeName && session.collegeName) {
        updates.signupCollegeName = session.collegeName;
      }
      if (resolvedBranch && (!user.branch || user.branch !== resolvedBranch)) {
        updates.branch = resolvedBranch;
      }
      if (Object.keys(updates).length > 0) {
        user = await usersRepository.update(user.id, updates);
      }
    }

    // Check if lead already joined this session
    let lead = await presentationsRepository.getLeadBySessionAndPhone(
      session.id,
      normalizedPhone
    );

    if (!lead) {
      lead = await presentationsRepository.createLead({
        sessionId: session.id,
        collegeId: session.collegeId,
        userId: user?.id ?? null,
        name: formattedName,
        phone: normalizedPhone,
        email: body.email ? body.email.trim().toLowerCase() : null,
        branch: resolvedBranch,
        yearOfStudy: resolvedYear,
        totalScore: 0,
        streak: 0,
        responses: {},
      });
    } else if (resolvedBranch && !lead.branch) {
      const updated = await presentationsRepository.updateLead(lead.id, {
        branch: resolvedBranch,
        yearOfStudy: resolvedYear || lead.yearOfStudy,
      });
      if (updated) lead = updated;
    }

    return {
      lead,
      session,
      presentation,
    };
  },

  async listSessionLeads(sessionId: string): Promise<PresentationLead[]> {
    return presentationsRepository.listLeadsBySession(sessionId);
  },

  async getSessionAnalytics(sessionId: string): Promise<any> {
    const session = await presentationsRepository.getSessionById(sessionId);
    if (!session) throw new NotFoundError("Session not found");

    const presentation = await presentationsRepository.getPresentationById(
      session.presentationId
    );
    const leads = await presentationsRepository.listLeadsBySession(sessionId);

    // 1. Calculate Timings & Duration
    const startedAt = session.startedAt || session.createdAt;
    const endedAt =
      session.endedAt || (session.status === "ENDED" ? session.updatedAt : null);
    let durationSeconds = 0;
    if (startedAt && endedAt) {
      durationSeconds = Math.max(
        0,
        Math.floor(
          (new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000
        )
      );
    } else if (startedAt) {
      durationSeconds = Math.max(
        0,
        Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)
      );
    }

    // 2. Branch & Year breakdown
    const branchCounts: Record<string, number> = {};
    const yearCounts: Record<string, number> = {};
    leads.forEach((l) => {
      const b = (l.branch || "Other").trim();
      branchCounts[b] = (branchCounts[b] || 0) + 1;
      const y = (l.yearOfStudy || "Not Specified").trim();
      yearCounts[y] = (yearCounts[y] || 0) + 1;
    });

    // 3. Quiz & Survey Analysis per slide + Comprehensive Slide Breakdown
    const slides = (presentation?.slides as any[]) || [];
    const questionAnalytics: any[] = [];
    const surveyAnalytics: any[] = [];
    const slideAnalytics: any[] = [];

    slides.forEach((slide, idx) => {
      const slideId = slide.id || `slide-${idx}`;
      const slideType = (slide.type || "CONTENT").toUpperCase();
      const title = slide.title || `Slide ${idx + 1}`;
      const subtitle = slide.subtitle || "";

      let isInteractive = false;
      let slideQuizData: any = null;
      let slideSurveyData: any = null;

      // Check if Quiz slide
      if (
        slideType.includes("QUIZ") ||
        slide.quizQuestion ||
        slide.correctOptionIndex !== undefined
      ) {
        isInteractive = true;
        const options = slide.options || slide.quizOptions || [];
        const correctIndex = slide.correctOptionIndex ?? 0;
        const optionStats = options.map((opt: any, optIdx: number) => ({
          index: optIdx,
          label:
            typeof opt === "string"
              ? opt
              : (opt as any)?.text || `Option ${optIdx + 1}`,
          votes: 0,
          percentage: 0,
          isCorrect: optIdx === correctIndex,
          voters: [] as { name: string; branch: string; phone: string }[],
        }));

        let totalAnswers = 0;
        let correctCount = 0;
        let totalTimeMs = 0;

        leads.forEach((l) => {
          const resp = (l.responses as any)?.[slideId];
          if (resp && resp.optionIndex !== undefined) {
            totalAnswers++;
            const chosen = Number(resp.optionIndex);
            if (optionStats[chosen]) {
              optionStats[chosen].votes++;
              optionStats[chosen].voters.push({
                name: l.name,
                branch: l.branch || "General",
                phone: l.phone,
              });
            }
            if (chosen === correctIndex) {
              correctCount++;
            }
            if (resp.responseTimeMs || resp.timeTakenMs) {
              totalTimeMs += Number(resp.responseTimeMs || resp.timeTakenMs);
            }
          }
        });

        if (totalAnswers > 0) {
          optionStats.forEach((o: any) => {
            o.percentage = Math.round((o.votes / totalAnswers) * 100);
          });
        }

        slideQuizData = {
          slideIndex: idx,
          slideId,
          title,
          question:
            slide.quizQuestion ||
            slide.title ||
            slide.subtitle ||
            "Speed Quiz Question",
          correctOptionIndex: correctIndex,
          correctOptionLabel: optionStats[correctIndex]?.label || "N/A",
          options: optionStats,
          totalSubmissions: totalAnswers,
          correctCount,
          accuracyRate:
            totalAnswers > 0 ? Math.round((correctCount / totalAnswers) * 100) : 0,
          averageTimeMs:
            totalAnswers > 0 ? Math.round(totalTimeMs / totalAnswers) : 0,
        };
        questionAnalytics.push(slideQuizData);
      }

      // Check if Poll / Survey slide
      if (
        slideType.includes("POLL") ||
        slideType.includes("SURVEY") ||
        slideType === "CAREER_SURVEY" ||
        slide.pollOptions ||
        (slide.options && slide.correctOptionIndex === undefined)
      ) {
        isInteractive = true;
        const options = slide.pollOptions || slide.options || [];
        const optionStats = options.map((opt: any, optIdx: number) => ({
          index: optIdx,
          label:
            typeof opt === "string"
              ? opt
              : opt?.text || opt?.label || `Option ${optIdx + 1}`,
          votes: 0,
          percentage: 0,
          branchBreakdown: {} as Record<string, number>,
          voters: [] as { name: string; branch: string; phone: string }[],
        }));

        let totalVotes = 0;

        leads.forEach((l) => {
          const resp = (l.responses as any)?.[slideId];
          if (resp && resp.optionIndex !== undefined) {
            totalVotes++;
            const chosen = Number(resp.optionIndex);
            if (optionStats[chosen]) {
              optionStats[chosen].votes++;
              const b = (l.branch || "Other").trim();
              optionStats[chosen].branchBreakdown[b] =
                (optionStats[chosen].branchBreakdown[b] || 0) + 1;
              optionStats[chosen].voters.push({
                name: l.name,
                branch: l.branch || "General",
                phone: l.phone,
              });
            }
          }
        });

        if (totalVotes > 0) {
          optionStats.forEach((o: any) => {
            o.percentage = Math.round((o.votes / totalVotes) * 100);
          });
        }

        slideSurveyData = {
          slideIndex: idx,
          slideId,
          title,
          subtitle,
          options: optionStats,
          totalVotes,
        };
        surveyAnalytics.push(slideSurveyData);
      }

      // Add to comprehensive Slide Analytics
      slideAnalytics.push({
        slideIndex: idx,
        slideId,
        title,
        subtitle,
        type: slideType,
        isInteractive,
        quiz: slideQuizData,
        survey: slideSurveyData,
      });
    });

    // 4. Extract Instant Pulse Polls (YES / NO) from Leads Responses
    const instantPollsMap = new Map<string, {
      pollId: string;
      question: string;
      yesVotes: number;
      noVotes: number;
      totalVotes: number;
      yesVoters: { name: string; branch: string; phone: string }[];
      noVoters: { name: string; branch: string; phone: string }[];
    }>();

    leads.forEach((l) => {
      const respObj = (l.responses as any) || {};
      Object.entries(respObj).forEach(([key, val]: [string, any]) => {
        if (
          val &&
          (val.type === "INSTANT_POLL" || key.startsWith("poll_"))
        ) {
          const pId = val.pollId || key;
          if (!instantPollsMap.has(pId)) {
            instantPollsMap.set(pId, {
              pollId: pId,
              question: val.question || "YES or NO?",
              yesVotes: 0,
              noVotes: 0,
              totalVotes: 0,
              yesVoters: [],
              noVoters: [],
            });
          }
          const pollEntry = instantPollsMap.get(pId)!;
          pollEntry.totalVotes++;
          if (val.optionIndex === 0 || val.choice === "YES") {
            pollEntry.yesVotes++;
            pollEntry.yesVoters.push({
              name: l.name,
              branch: l.branch || "General",
              phone: l.phone,
            });
          } else {
            pollEntry.noVotes++;
            pollEntry.noVoters.push({
              name: l.name,
              branch: l.branch || "General",
              phone: l.phone,
            });
          }
        }
      });
    });

    const instantPollAnalytics = Array.from(instantPollsMap.values()).map((p) => {
      const yesPct = p.totalVotes > 0 ? Math.round((p.yesVotes / p.totalVotes) * 100) : 0;
      const noPct = p.totalVotes > 0 ? Math.round((p.noVotes / p.totalVotes) * 100) : 0;
      return {
        ...p,
        yesPercentage: yesPct,
        noPercentage: noPct,
      };
    });

    // 5. Overall Scores & Participation
    const totalLeads = leads.length;
    const scores = leads.map((l) => l.totalScore || 0);
    const avgScore =
      totalLeads > 0
        ? Math.round(scores.reduce((a, b) => a + b, 0) / totalLeads)
        : 0;
    const maxScore = scores.length > 0 ? Math.max(...scores) : 0;
    const activeParticipants = leads.filter(
      (l) => Object.keys((l.responses as any) || {}).length > 0
    ).length;
    const participationRate =
      totalLeads > 0
        ? Math.round((activeParticipants / totalLeads) * 100)
        : 0;

    // Build fast lookup map for slides
    const slideLookup = new Map<string, any>();
    slides.forEach((s, idx) => {
      const sId = s.id || `slide-${idx}`;
      slideLookup.set(sId, { ...s, slideIndex: idx });
      slideLookup.set(`slide-${idx}`, { ...s, slideIndex: idx });
      if (s.id) slideLookup.set(s.id, { ...s, slideIndex: idx });
    });

    return {
      session: {
        id: session.id,
        sessionCode: session.sessionCode,
        collegeId: session.collegeId,
        collegeName: session.collegeName,
        presentationId: session.presentationId,
        presentationTitle: presentation?.title || "Presentation Deck",
        status: session.status,
        startedAt,
        endedAt,
        durationSeconds,
        totalSlides: slides.length,
      },
      summary: {
        totalAttendees: totalLeads,
        activeParticipants,
        participationRate,
        averageScore: avgScore,
        highestScore: maxScore,
        totalQuizzes: questionAnalytics.length,
        totalSurveys: surveyAnalytics.length,
        totalInstantPolls: instantPollAnalytics.length,
        branchDistribution: branchCounts,
        yearDistribution: yearCounts,
      },
      questions: questionAnalytics,
      surveys: surveyAnalytics,
      slides: slideAnalytics,
      instantPolls: instantPollAnalytics,
      leads: leads.map((l, index) => {
        const respMap = (l.responses as any) || {};
        let correctCount = 0;
        let quizzesAnswered = 0;

        questionAnalytics.forEach((q) => {
          const r = respMap[q.slideId];
          if (r && r.optionIndex !== undefined) {
            quizzesAnswered++;
            if (r.optionIndex === q.correctOptionIndex) {
              correctCount++;
            }
          }
        });

        const leadAccuracy =
          quizzesAnswered > 0
            ? Math.round((correctCount / quizzesAnswered) * 100)
            : 0;

        // Build enriched chronological responses list for this student
        const enrichedResponses: any[] = [];
        Object.entries(respMap).forEach(([key, val]: [string, any]) => {
          if (!val) return;
          const isInstantPoll = val.type === "INSTANT_POLL" || key.startsWith("poll_");

          if (isInstantPoll) {
            enrichedResponses.push({
              key,
              type: "INSTANT_POLL",
              title: val.question || "YES or NO?",
              chosenOption: val.choice || (val.optionIndex === 0 ? "YES 👍" : "NO 👎"),
              choice: val.choice || (val.optionIndex === 0 ? "YES" : "NO"),
              responseTimeMs: val.responseTimeMs,
              isCorrect: undefined,
            });
          } else {
            const slideInfo = slideLookup.get(key) || slideLookup.get(val.slideId);
            const rawType = (slideInfo?.type || val.slideType || "POLL").toUpperCase();
            const isQuiz =
              rawType.includes("QUIZ") ||
              slideInfo?.correctOptionIndex !== undefined ||
              (val.isCorrect !== undefined && typeof val.isCorrect === "boolean");
            const options =
              slideInfo?.options ||
              slideInfo?.pollOptions ||
              slideInfo?.quizOptions ||
              [];

            let chosenOptionText = "";
            if (val.optionIndex !== undefined && options[val.optionIndex]) {
              const opt = options[val.optionIndex];
              chosenOptionText =
                typeof opt === "string"
                  ? opt
                  : opt?.text || opt?.label || `Option ${val.optionIndex + 1}`;
            } else if (val.choice) {
              chosenOptionText = val.choice;
            } else if (val.optionIndex !== undefined) {
              chosenOptionText = `Option ${val.optionIndex + 1}`;
            }

            let isAnswerCorrect: boolean | undefined = undefined;
            let correctOptionText = "";
            if (isQuiz) {
              const correctIdx = slideInfo?.correctOptionIndex ?? 0;
              isAnswerCorrect =
                val.isCorrect !== undefined
                  ? val.isCorrect
                  : val.optionIndex === correctIdx;
              const corrOpt = options[correctIdx];
              correctOptionText =
                typeof corrOpt === "string"
                  ? corrOpt
                  : corrOpt?.text || corrOpt?.label || `Option ${correctIdx + 1}`;
            }

            enrichedResponses.push({
              key,
              slideIndex: slideInfo?.slideIndex,
              type: isQuiz ? "QUIZ" : "POLL",
              title:
                slideInfo?.quizQuestion ||
                slideInfo?.title ||
                val.question ||
                `Slide Interaction`,
              chosenOption: chosenOptionText || "Selected Option",
              optionIndex: val.optionIndex,
              isCorrect: isQuiz ? isAnswerCorrect : undefined,
              correctOption: isQuiz ? correctOptionText : undefined,
              pointsEarned: val.pointsEarned || 0,
              responseTimeMs: val.responseTimeMs,
            });
          }
        });

        return {
          id: l.id,
          name: l.name,
          phone: l.phone,
          email: l.email,
          branch: l.branch || "Not Specified",
          yearOfStudy: l.yearOfStudy || "Not Specified",
          totalScore: l.totalScore || 0,
          rank: index + 1,
          streak: l.streak || 0,
          joinedAt: l.joinedAt,
          responses: respMap,
          enrichedResponses,
          responsesCount: Object.keys(respMap).length,
          quizzesAnswered,
          correctQuizzes: correctCount,
          accuracyRate: leadAccuracy,
        };
      }),
    };
  },
};
